import {
  TIXFIX_DEFAULT_CLIENT_MAX_BUFFERED_EVENTS,
  TIXFIX_DEFAULT_ENDPOINT,
  TIXFIX_DEFAULT_FLUSH_INTERVAL_MILLISECONDS,
  TIXFIX_MAX_NAME_LENGTH,
  TIXFIX_ROUTE_LOG_EVENTS,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import { tixFixCreateIdentifier } from "../shared/tixFixIdentifiers";
import { tixFixToJsonObject } from "../shared/tixFixJson";
import {
  tixFixRedactJsonObject,
  tixFixRedactText,
} from "../shared/tixFixRedaction";
import type {
  TixFixInternalErrorListener,
  TixFixJsonObject,
  TixFixLogEventInput,
  TixFixLogEventKind,
} from "../shared/tixFixTypes";
import { tixFixReadEnvironment } from "./capture/tixFixEnvironment";
import {
  createTixFixBrowserIdentity,
  type TixFixBrowserIdentity,
} from "./tixFixBrowserIdentity";
import type { TixFixClientConfig } from "./tixFixClientTypes";
import { TixFixEventBuffer } from "./tixFixEventBuffer";
import {
  createTixFixRequestSender,
  type TixFixRequestSender,
} from "./tixFixRequestSender";
import { createTixFixFetchTransport } from "./tixFixTransport";

/** The parts every client method is built from. */
export interface TixFixClientRuntime {
  endpoint: string;
  identity: TixFixBrowserIdentity;
  buffer: TixFixEventBuffer;
  sendRequest: TixFixRequestSender;
  reportInternalError: TixFixInternalErrorListener;
  /** Buffers an event. Returns it as kept, or `null` when it was dropped. */
  record: (
    kind: TixFixLogEventKind,
    name: string,
    data: Record<string, unknown>,
  ) => TixFixLogEventInput | null;
  readEnvironment: () => TixFixJsonObject;
}

export function createTixFixClientRuntime(
  config: TixFixClientConfig,
): TixFixClientRuntime {
  const endpoint = (config.endpoint ?? TIXFIX_DEFAULT_ENDPOINT).replace(
    /\/+$/,
    "",
  );
  const reportInternalError = config.onInternalError ?? createConsoleReporter();
  const identity = createTixFixBrowserIdentity(reportInternalError);
  const sendRequest = createTixFixRequestSender(
    config.transport ?? createTixFixFetchTransport(endpoint, config.getHeaders),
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
      ...tixFixReadEnvironment(),
      ...config.environment,
    }),
  };
}

function createConsoleReporter(): TixFixInternalErrorListener {
  // Bound before capture patches the console, so reports are not captured.
  const originalWarn = console.warn.bind(console);
  return (error) => {
    originalWarn("[TixFix]", error);
  };
}

function createBuffer(
  config: TixFixClientConfig,
  identity: TixFixBrowserIdentity,
  sendRequest: TixFixRequestSender,
  reportInternalError: TixFixInternalErrorListener,
): TixFixEventBuffer {
  return new TixFixEventBuffer({
    flushIntervalMilliseconds:
      config.flushIntervalMilliseconds ??
      TIXFIX_DEFAULT_FLUSH_INTERVAL_MILLISECONDS,
    maxBufferedEvents:
      config.maxBufferedEvents ?? TIXFIX_DEFAULT_CLIENT_MAX_BUFFERED_EVENTS,
    reportInternalError,
    sendBatch: async (events, isPageClosing) => {
      await sendRequest({
        method: "POST",
        path: `/${TIXFIX_ROUTE_LOG_EVENTS}`,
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
  config: TixFixClientConfig,
  identity: TixFixBrowserIdentity,
  {
    kind,
    name,
    data,
  }: Pick<TixFixLogEventInput, "kind" | "name"> & {
    data: Record<string, unknown>;
  },
): TixFixLogEventInput | null {
  if (typeof name !== "string" || name.trim() === "") {
    throw new TixFixError("invalid_input", "An event needs a name");
  }
  const event: TixFixLogEventInput = {
    eventId: tixFixCreateIdentifier(),
    sessionId: identity.getSessionId(),
    kind,
    name: tixFixRedactText(name).slice(0, TIXFIX_MAX_NAME_LENGTH),
    data: tixFixRedactJsonObject(tixFixToJsonObject(data)),
    occurredAt: new Date().toISOString(),
  };
  return config.redact ? config.redact(event) : event;
}
