const HASH_ROUTE_PREFIX = "#/";

/**
 * Describes a URL without its query or fragment, which often hold tokens and
 * personal data. Hash-router paths are kept because they are the page itself.
 */
export function quickTixSummariseUrl(rawUrl: string): string {
  if (!URL.canParse(rawUrl, window.location.href)) return "[invalid URL]";
  const url = new URL(rawUrl, window.location.href);
  if (!url.protocol.startsWith("http")) return url.protocol;
  const origin = url.origin === window.location.origin ? "" : url.origin;
  const hashRoute = url.hash.startsWith(HASH_ROUTE_PREFIX)
    ? (url.hash.split("?")[0] ?? "")
    : "";
  return origin + url.pathname + hashRoute;
}
