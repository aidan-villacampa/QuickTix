import type { QuickTixCaptureInstaller } from "./quickTixCaptureTypes";
import { quickTixPatchMethod } from "./quickTixMethodPatch";
import { quickTixSummariseUrl } from "./quickTixUrlSummary";

export const quickTixInstallNavigationCapture: QuickTixCaptureInstaller = (
  context,
) => {
  let isActive = true;
  let currentPage = quickTixSummariseUrl(window.location.href);
  const recordPageChange = () => {
    if (!isActive) return;
    context.contain(() => {
      const nextPage = quickTixSummariseUrl(window.location.href);
      if (nextPage === currentPage) return;
      context.record("navigation", nextPage, { from: currentPage });
      currentPage = nextPage;
    });
  };
  const watchHistoryMethod = (methodName: "pushState" | "replaceState") =>
    quickTixPatchMethod(window.history, methodName, (original) => {
      return function (this: History, ...parameters: unknown[]) {
        Reflect.apply(original as () => void, this, parameters);
        recordPageChange();
      };
    });

  context.record("navigation", currentPage, { from: null });
  const removers = [
    watchHistoryMethod("pushState"),
    watchHistoryMethod("replaceState"),
  ];
  window.addEventListener("popstate", recordPageChange);
  window.addEventListener("hashchange", recordPageChange);
  return () => {
    isActive = false;
    for (const remove of removers) remove();
    window.removeEventListener("popstate", recordPageChange);
    window.removeEventListener("hashchange", recordPageChange);
  };
};
