import {
  TIXFIX_HTTP_STATUS,
  TIXFIX_JSON_CONTENT_TYPE,
} from "../shared/tixFixConstants";
import type {
  TixFixClientConfig,
  TixFixTransport,
  TixFixTransportRequest,
  TixFixTransportResponse,
} from "./tixFixClientTypes";

/** Creates the default transport. Keeps the `fetch` that exists right now. */
export function createTixFixFetchTransport(
  endpoint: string,
  getHeaders: TixFixClientConfig["getHeaders"],
): TixFixTransport {
  // Bound before capture patches fetch, so TixFix never records itself.
  const originalFetch = globalThis.fetch.bind(globalThis);
  return async (request) => {
    // Beacons cannot carry custom headers, so authenticated apps use fetch.
    if (
      request.isPageClosing &&
      !getHeaders &&
      sendAsBeacon(endpoint, request)
    ) {
      return { status: TIXFIX_HTTP_STATUS.accepted, body: null };
    }
    const response = await originalFetch(endpoint + request.path, {
      method: request.method,
      credentials: "same-origin",
      keepalive: request.isPageClosing,
      headers: {
        ...(request.body && { "content-type": TIXFIX_JSON_CONTENT_TYPE }),
        ...request.headers,
        ...(await getHeaders?.()),
      },
      ...(request.body && { body: JSON.stringify(request.body) }),
    });
    return readResponse(response);
  };
}

function sendAsBeacon(
  endpoint: string,
  { path, body }: TixFixTransportRequest,
): boolean {
  if (!("sendBeacon" in navigator)) return false;
  const payload = new Blob([JSON.stringify(body)], {
    type: TIXFIX_JSON_CONTENT_TYPE,
  });
  return navigator.sendBeacon(endpoint + path, payload);
}

async function readResponse(
  response: Response,
): Promise<TixFixTransportResponse> {
  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes(TIXFIX_JSON_CONTENT_TYPE);
  const body: unknown = isJson ? await response.json() : null;
  return { status: response.status, body };
}
