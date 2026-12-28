import { TIXFIX_ROUTE_IDENTITY } from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import { tixFixInstallCapture } from "./capture/tixFixInstallCapture";
import {
  createTixFixClientRuntime,
  type TixFixClientRuntime,
} from "./tixFixClientRuntime";
import type { TixFixClient, TixFixClientConfig } from "./tixFixClientTypes";
import {
  createTixFixErrorReporter,
  type TixFixErrorReporter,
} from "./tixFixErrorReporter";
import { createTixFixTicketRequests } from "./tixFixTicketRequests";

/**
 * Starts recording activity in this browser. Create one client per page load.
 * Outside a browser it records nothing, so it is safe to import when
 * rendering on a server.
 */
export function createTixFixClient(
  config: TixFixClientConfig = {},
): TixFixClient {
  const runtime = createTixFixClientRuntime(config);
  const errorReporter = createTixFixErrorReporter(runtime);
  const contain = createContainment(runtime);
  const stopCapture = startCapture(config, runtime, errorReporter, contain);
  return {
    ...createIdentityMethods(runtime),
    ...createTixFixTicketRequests(runtime),
    tixFixLogEvent(name, data = {}) {
      contain(() => {
        runtime.record("custom", name, data);
      });
    },
    tixFixReportError: (error) => errorReporter.report(error),
    tixFixFlush: () => runtime.buffer.flush(),
    async tixFixShutdown() {
      stopCapture();
      await runtime.buffer.flush();
      runtime.buffer.clear();
    },
  };
}

function createContainment(
  runtime: TixFixClientRuntime,
): (action: () => void) => void {
  return (action) => {
    try {
      action();
    } catch (error) {
      runtime.reportInternalError(error);
    }
  };
}

function startCapture(
  config: TixFixClientConfig,
  runtime: TixFixClientRuntime,
  errorReporter: TixFixErrorReporter,
  contain: (action: () => void) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const shouldOpenTickets = config.autoTicketOnError ?? true;
  const removeCapture = tixFixInstallCapture(
    {
      endpoint: runtime.endpoint,
      contain,
      record: (kind, name, data) => {
        runtime.record(kind, name, data);
      },
      reportError: (thrown) => {
        if (shouldOpenTickets) void errorReporter.report(thrown);
        else errorReporter.log(thrown);
      },
    },
    config.capture ?? {},
  );
  const onPageHidden = () => {
    if (document.visibilityState !== "hidden") return;
    contain(() => {
      runtime.buffer.flushOnPageClose();
    });
  };
  // Mobile browsers often discard a hidden page without a further event.
  document.addEventListener("visibilitychange", onPageHidden);
  return () => {
    removeCapture();
    document.removeEventListener("visibilitychange", onPageHidden);
  };
}

function createIdentityMethods(
  runtime: TixFixClientRuntime,
): Pick<TixFixClient, "tixFixIdentifyUser" | "tixFixResetIdentity"> {
  const { buffer, identity, sendRequest, reportInternalError } = runtime;
  let identifiedUserId: string | null = null;
  const linkUser = (userId: string) =>
    sendRequest({
      method: "POST",
      path: `/${TIXFIX_ROUTE_IDENTITY}`,
      body: { userId },
    });
  return {
    async tixFixIdentifyUser(userId) {
      if (userId === identifiedUserId) return true;
      try {
        await linkUser(userId).catch((error: unknown) => {
          if (!isIdentityConflict(error)) throw error;
          // Someone else used this browser and logged out without a reset.
          identity.rotate();
          return linkUser(userId);
        });
        identifiedUserId = userId;
        return true;
      } catch (error) {
        reportInternalError(error);
        return false;
      }
    },
    async tixFixResetIdentity() {
      await buffer.flush();
      // Events that could not be sent must not follow the next visitor.
      buffer.clear();
      identity.rotate();
      identifiedUserId = null;
    },
  };
}

function isIdentityConflict(error: unknown): boolean {
  return error instanceof TixFixError && error.code === "conflict";
}
