import { QUICKTIX_ROUTE_IDENTITY } from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import { quickTixInstallCapture } from "./capture/quickTixInstallCapture";
import {
  createQuickTixClientRuntime,
  type QuickTixClientRuntime,
} from "./quickTixClientRuntime";
import type {
  QuickTixClient,
  QuickTixClientConfig,
} from "./quickTixClientTypes";
import {
  createQuickTixErrorReporter,
  type QuickTixErrorReporter,
} from "./quickTixErrorReporter";
import { createQuickTixTicketRequests } from "./quickTixTicketRequests";

/**
 * Starts recording activity in this browser. Create one client per page load.
 * Outside a browser it records nothing, so it is safe to import when
 * rendering on a server.
 */
export function createQuickTixClient(
  config: QuickTixClientConfig = {},
): QuickTixClient {
  const runtime = createQuickTixClientRuntime(config);
  const errorReporter = createQuickTixErrorReporter(runtime);
  const contain = createContainment(runtime);
  const stopCapture = startCapture(config, runtime, errorReporter, contain);
  return {
    ...createIdentityMethods(runtime),
    ...createQuickTixTicketRequests(runtime),
    quickTixLogEvent(name, data = {}) {
      contain(() => {
        runtime.record("custom", name, data);
      });
    },
    quickTixReportError: (error) => errorReporter.report(error),
    quickTixFlush: () => runtime.buffer.flush(),
    async quickTixShutdown() {
      stopCapture();
      await runtime.buffer.flush();
      runtime.buffer.clear();
    },
  };
}

function createContainment(
  runtime: QuickTixClientRuntime,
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
  config: QuickTixClientConfig,
  runtime: QuickTixClientRuntime,
  errorReporter: QuickTixErrorReporter,
  contain: (action: () => void) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const shouldOpenTickets = config.autoTicketOnError ?? true;
  const removeCapture = quickTixInstallCapture(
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
  runtime: QuickTixClientRuntime,
): Pick<QuickTixClient, "quickTixIdentifyUser" | "quickTixResetIdentity"> {
  const { buffer, identity, sendRequest, reportInternalError } = runtime;
  let identifiedUserId: string | null = null;
  const linkUser = (userId: string) =>
    sendRequest({
      method: "POST",
      path: `/${QUICKTIX_ROUTE_IDENTITY}`,
      body: { userId },
    });
  return {
    async quickTixIdentifyUser(userId) {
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
    async quickTixResetIdentity() {
      await buffer.flush();
      // Events that could not be sent must not follow the next visitor.
      buffer.clear();
      identity.rotate();
      identifiedUserId = null;
    },
  };
}

function isIdentityConflict(error: unknown): boolean {
  return error instanceof QuickTixError && error.code === "conflict";
}
