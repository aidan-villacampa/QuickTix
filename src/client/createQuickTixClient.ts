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
import { createQuickTixIdentityMethods } from "./quickTixIdentityMethods";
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
    ...createQuickTixIdentityMethods(runtime),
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
