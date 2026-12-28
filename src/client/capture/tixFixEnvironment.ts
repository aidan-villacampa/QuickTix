import type { TixFixJsonObject } from "../../shared/tixFixTypes";
import { tixFixSummariseUrl } from "./tixFixUrlSummary";

/** Describes the browser and device. Empty outside a browser. */
export function tixFixReadEnvironment(): TixFixJsonObject {
  if (typeof window === "undefined") return {};
  return {
    page: tixFixSummariseUrl(window.location.href),
    userAgent: navigator.userAgent,
    language: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    screen: `${window.screen.width}x${window.screen.height}`,
    isOnline: navigator.onLine,
  };
}
