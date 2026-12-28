import type { TixFixInternalErrorListener } from "../shared/tixFixTypes";
import type {
  TixFixServerEventListener,
  TixFixServerEventMap,
  TixFixServerEventName,
} from "./tixFixServerTypes";

export interface TixFixEventHooks {
  subscribe<Name extends TixFixServerEventName>(
    eventName: Name,
    listener: TixFixServerEventListener<Name>,
  ): () => void;
  emit<Name extends TixFixServerEventName>(
    eventName: Name,
    payload: TixFixServerEventMap[Name],
  ): Promise<void>;
}

type ListenerSets = {
  [Name in TixFixServerEventName]?: Set<TixFixServerEventListener<Name>>;
};

export function createTixFixEventHooks(
  reportInternalError: TixFixInternalErrorListener,
): TixFixEventHooks {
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

function getListeners<Name extends TixFixServerEventName>(
  listenerSets: ListenerSets,
  eventName: Name,
): Set<TixFixServerEventListener<Name>> {
  const existing = listenerSets[eventName];
  if (existing) return existing;
  const created = new Set<TixFixServerEventListener<Name>>();
  (listenerSets as Record<string, unknown>)[eventName] = created;
  return created;
}
