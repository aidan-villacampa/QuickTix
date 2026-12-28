import type { QuickTixCaptureInstaller } from "./quickTixCaptureTypes";

/** Browsers raise this for harmless layout timing. It is never a bug report. */
const HARMLESS_ERROR = /^ResizeObserver loop/;

export const quickTixInstallErrorCapture: QuickTixCaptureInstaller = (
  context,
) => {
  const onError = (event: ErrorEvent) => {
    context.contain(() => {
      if (HARMLESS_ERROR.test(event.message)) return;
      // Errors from cross-origin scripts arrive without an error object.
      const thrown: unknown = event.error ?? { message: event.message };
      context.reportError(thrown);
    });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    context.contain(() => {
      context.reportError(event.reason);
    });
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
};
