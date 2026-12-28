import type { QuickTixJsonObject } from "../../shared/quickTixTypes";
import { quickTixSummariseUrl } from "./quickTixUrlSummary";

/** Describes the browser and device. Empty outside a browser. */
export function quickTixReadEnvironment(): QuickTixJsonObject {
  if (typeof window === "undefined") return {};
  return {
    page: quickTixSummariseUrl(window.location.href),
    userAgent: navigator.userAgent,
    language: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    screen: `${window.screen.width}x${window.screen.height}`,
    isOnline: navigator.onLine,
  };
}
