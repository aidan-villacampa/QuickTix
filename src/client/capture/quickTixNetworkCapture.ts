import { QUICKTIX_HTTP_STATUS } from "../../shared/quickTixConstants";
import { quickTixToErrorDetails } from "../../shared/quickTixFingerprint";
import type {
  QuickTixCaptureContext,
  QuickTixCaptureInstaller,
} from "./quickTixCaptureTypes";
import { quickTixPatchMethod } from "./quickTixMethodPatch";
import { quickTixSummariseUrl } from "./quickTixUrlSummary";

interface RequestDescription {
  method: string;
  url: string;
}

type RecordFailure = (
  request: RequestDescription,
  startedAt: number,
  outcome: { status: number } | { reason: string },
) => void;

export const quickTixInstallNetworkCapture: QuickTixCaptureInstaller = (
  context,
) => {
  let isActive = true;
  const recordFailure: RecordFailure = (request, startedAt, outcome) => {
    if (!isActive) return;
    context.contain(() => {
      recordFailedRequest(context, request, startedAt, outcome);
    });
  };
  const removers = [
    patchFetch(recordFailure),
    ...patchXmlHttpRequest(recordFailure),
  ];
  return () => {
    isActive = false;
    for (const remove of removers) remove();
  };
};

function recordFailedRequest(
  context: QuickTixCaptureContext,
  { method, url }: RequestDescription,
  startedAt: number,
  outcome: { status: number } | { reason: string },
): void {
  const summary = quickTixSummariseUrl(url);
  // A failed QuickTix upload must not create more events to upload.
  if (summary.startsWith(quickTixSummariseUrl(context.endpoint))) return;
  context.record("network", `${method} ${summary}`, {
    ...outcome,
    durationMilliseconds: Math.round(performance.now() - startedAt),
  });
}

function patchFetch(recordFailure: RecordFailure): () => void {
  return quickTixPatchMethod(globalThis, "fetch", (original: typeof fetch) => {
    return async (input: RequestInfo | URL, init?: RequestInit) => {
      const startedAt = performance.now();
      const request = describeFetch(input, init);
      try {
        const response = await original.call(globalThis, input, init);
        if (response.status >= QUICKTIX_HTTP_STATUS.badRequest) {
          recordFailure(request, startedAt, { status: response.status });
        }
        return response;
      } catch (error) {
        const { name, message } = quickTixToErrorDetails(error);
        const wasCancelled = name === "AbortError";
        if (!wasCancelled)
          recordFailure(request, startedAt, { reason: message });
        throw error;
      }
    };
  });
}

function describeFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): RequestDescription {
  const isRequest = typeof input === "object" && "method" in input;
  const method = init?.method ?? (isRequest ? input.method : "GET");
  const url = isRequest ? input.url : String(input);
  return { method: method.toUpperCase(), url };
}

function patchXmlHttpRequest(recordFailure: RecordFailure): (() => void)[] {
  const descriptions = new WeakMap<XMLHttpRequest, RequestDescription>();
  const prototype = window.XMLHttpRequest.prototype;
  const removeOpen = quickTixPatchMethod(prototype, "open", (original) => {
    return function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      descriptions.set(this, {
        method: method.toUpperCase(),
        url: String(url),
      });
      Reflect.apply(original as () => void, this, [method, url, ...rest]);
    };
  });
  const removeSend = quickTixPatchMethod(prototype, "send", (original) => {
    return function (this: XMLHttpRequest, ...parameters: unknown[]) {
      const description = descriptions.get(this);
      if (description) watchRequest(this, description, recordFailure);
      Reflect.apply(original as () => void, this, parameters);
    };
  });
  return [removeOpen, removeSend];
}

function watchRequest(
  request: XMLHttpRequest,
  description: RequestDescription,
  recordFailure: RecordFailure,
): void {
  const startedAt = performance.now();
  const options = { once: true };
  request.addEventListener(
    "load",
    () => {
      if (request.status < QUICKTIX_HTTP_STATUS.badRequest) return;
      recordFailure(description, startedAt, { status: request.status });
    },
    options,
  );
  for (const reason of ["error", "timeout"] as const) {
    request.addEventListener(
      reason,
      () => {
        recordFailure(description, startedAt, { reason });
      },
      options,
    );
  }
}
