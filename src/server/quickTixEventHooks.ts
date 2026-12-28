import type { QuickTixInternalErrorListener } from "../shared/quickTixTypes";
import type {
  QuickTixServerEventListener,
  QuickTixServerEventMap,
  QuickTixServerEventName,
} from "./quickTixServerTypes";

export interface QuickTixEventHooks {
  subscribe<Name extends QuickTixServerEventName>(
    eventName: Name,
    listener: QuickTixServerEventListener<Name>,
  ): () => void;
  emit<Name extends QuickTixServerEventName>(
    eventName: Name,
    payload: QuickTixServerEventMap[Name],
  ): Promise<void>;
}

type ListenerSets = {
  [Name in QuickTixServerEventName]?: Set<QuickTixServerEventListener<Name>>;
};

export function createQuickTixEventHooks(
  reportInternalError: QuickTixInternalErrorListener,
): QuickTixEventHooks {
  const listenerSets: ListenerSets = {};
  return {
    subscribe(eventName, listener) {
      const listeners = getListeners(listenerSets, eventName);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // Listeners are awaited because serverless hosts stop work after responding.
    async emit(eventName, payload) {
      const listeners = [...getListeners(listenerSets, eventName)];
      const results = await Promise.allSettled(
        listeners.map(async (listener) => {
          await listener(payload);
        }),
      );
      for (const result of results) {
        if (result.status === "rejected") reportInternalError(result.reason);
      }
    },
  };
}

function getListeners<Name extends QuickTixServerEventName>(
  listenerSets: ListenerSets,
  eventName: Name,
): Set<QuickTixServerEventListener<Name>> {
  const existing = listenerSets[eventName];
  if (existing) return existing;
  const created = new Set<QuickTixServerEventListener<Name>>();
  (listenerSets as Record<string, unknown>)[eventName] = created;
  return created;
}
