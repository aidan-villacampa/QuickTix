import {
  QUICKTIX_DEFAULT_CLIENT_MAX_BUFFERED_EVENTS,
  QUICKTIX_DEFAULT_ENDPOINT,
  QUICKTIX_DEFAULT_FLUSH_INTERVAL_MILLISECONDS,
  QUICKTIX_MAX_NAME_LENGTH,
  QUICKTIX_ROUTE_LOG_EVENTS,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import { quickTixCreateIdentifier } from "../shared/quickTixIdentifiers";
import { quickTixToJsonObject } from "../shared/quickTixJson";
import {
  quickTixRedactJsonObject,
  quickTixRedactText,
} from "../shared/quickTixRedaction";
import type {
  QuickTixInternalErrorListener,
  QuickTixJsonObject,
  QuickTixLogEventInput,
  QuickTixLogEventKind,
} from "../shared/quickTixTypes";
import { quickTixReadEnvironment } from "./capture/quickTixEnvironment";
import {
  createQuickTixBrowserIdentity,
  type QuickTixBrowserIdentity,
} from "./quickTixBrowserIdentity";
import type { QuickTixClientConfig } from "./quickTixClientTypes";
import { QuickTixEventBuffer } from "./quickTixEventBuffer";
import {
  createQuickTixRequestSender,
  type QuickTixRequestSender,
} from "./quickTixRequestSender";
import { createQuickTixFetchTransport } from "./quickTixTransport";

/** The parts every client method is built from. */
export interface QuickTixClientRuntime {
  endpoint: string;
  identity: QuickTixBrowserIdentity;
  buffer: QuickTixEventBuffer;
  sendRequest: QuickTixRequestSender;
  reportInternalError: QuickTixInternalErrorListener;
  /** Buffers an event. Returns it as kept, or `null` when it was dropped. */
  record: (
    kind: QuickTixLogEventKind,
    name: string,
    data: Record<string, unknown>,
  ) => QuickTixLogEventInput | null;
  readEnvironment: () => QuickTixJsonObject;
}

export function createQuickTixClientRuntime(
  config: QuickTixClientConfig,
): QuickTixClientRuntime {
  const endpoint = (config.endpoint ?? QUICKTIX_DEFAULT_ENDPOINT).replace(
    /\/+$/,
    "",
  );
  const reportInternalError = config.onInternalError ?? createConsoleReporter();
  const identity = createQuickTixBrowserIdentity(reportInternalError);
  const sendRequest = createQuickTixRequestSender(
    config.transport ??
      createQuickTixFetchTransport(endpoint, config.getHeaders),
    identity.getAnonymousId,
  );
  const buffer = createBuffer(
    config,
    identity,
    sendRequest,
    reportInternalError,
  );
  return {
    endpoint,
    identity,
    buffer,
    sendRequest,
    reportInternalError,
    record(kind, name, data) {
      // Rendering on a server has no user whose activity could be logged.
      if (typeof window === "undefined") return null;
      const event = buildEvent(config, identity, { kind, name, data });
      if (event) buffer.add(event);
      return event;
    },
    readEnvironment: () => ({
      ...quickTixReadEnvironment(),
      ...config.environment,
    }),
  };
}

function createConsoleReporter(): QuickTixInternalErrorListener {
  // Bound before capture patches the console, so reports are not captured.
  const originalWarn = console.warn.bind(console);
  return (error) => {
    originalWarn("[QuickTix]", error);
  };
}

function createBuffer(
  config: QuickTixClientConfig,
  identity: QuickTixBrowserIdentity,
  sendRequest: QuickTixRequestSender,
  reportInternalError: QuickTixInternalErrorListener,
): QuickTixEventBuffer {
  return new QuickTixEventBuffer({
    flushIntervalMilliseconds:
      config.flushIntervalMilliseconds ??
      QUICKTIX_DEFAULT_FLUSH_INTERVAL_MILLISECONDS,
    maxBufferedEvents:
      config.maxBufferedEvents ?? QUICKTIX_DEFAULT_CLIENT_MAX_BUFFERED_EVENTS,
    reportInternalError,
    sendBatch: async (events, isPageClosing) => {
      await sendRequest({
        method: "POST",
        path: `/${QUICKTIX_ROUTE_LOG_EVENTS}`,
        isPageClosing,
        body: {
          anonymousId: identity.getAnonymousId(),
          sentAt: new Date().toISOString(),
          events,
        },
      });
    },
  });
}

function buildEvent(
  config: QuickTixClientConfig,
  identity: QuickTixBrowserIdentity,
  {
    kind,
    name,
    data,
  }: Pick<QuickTixLogEventInput, "kind" | "name"> & {
    data: Record<string, unknown>;
  },
): QuickTixLogEventInput | null {
  if (typeof name !== "string" || name.trim() === "") {
    throw new QuickTixError("invalid_input", "An event needs a name");
  }
  const event: QuickTixLogEventInput = {
    eventId: quickTixCreateIdentifier(),
    sessionId: identity.getSessionId(),
    kind,
    name: quickTixRedactText(name).slice(0, QUICKTIX_MAX_NAME_LENGTH),
    data: quickTixRedactJsonObject(quickTixToJsonObject(data)),
    occurredAt: new Date().toISOString(),
  };
  return config.redact ? config.redact(event) : event;
}
