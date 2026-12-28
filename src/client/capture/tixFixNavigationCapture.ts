import type { TixFixCaptureInstaller } from "./tixFixCaptureTypes";
import { tixFixPatchMethod } from "./tixFixMethodPatch";
import { tixFixSummariseUrl } from "./tixFixUrlSummary";

export const tixFixInstallNavigationCapture: TixFixCaptureInstaller = (
  context,
) => {
  let isActive = true;
  let currentPage = tixFixSummariseUrl(window.location.href);
  const recordPageChange = () => {
    if (!isActive) return;
    context.contain(() => {
      const nextPage = tixFixSummariseUrl(window.location.href);
      if (nextPage === currentPage) return;
      context.record("navigation", nextPage, { from: currentPage });
      currentPage = nextPage;
    });
  };
  const watchHistoryMethod = (methodName: "pushState" | "replaceState") =>
    tixFixPatchMethod(window.history, methodName, (original) => {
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
