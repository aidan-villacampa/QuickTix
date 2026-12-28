import type { IncomingMessage, ServerResponse } from "node:http";

import {
  QUICKTIX_HTTP_STATUS,
  QUICKTIX_MAX_REQUEST_BODY_BYTES,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import type { QuickTixServer } from "./createQuickTixServer";
import { quickTixPayloadTooLargeError } from "./quickTixRequestBody";
import { quickTixJsonResponse } from "./quickTixRequestHandler";

/** Fields that Express-style frameworks add to Node's request. */
type FrameworkRequest = IncomingMessage & {
  originalUrl?: string;
  body?: unknown;
};

export type QuickTixNodeHttpHandler = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void>;

/** Adapts the request handler to Node's `http` server and Express-style apps. */
export function createQuickTixNodeHttpHandler(
  server: Pick<QuickTixServer, "quickTixHandleRequest">,
): QuickTixNodeHttpHandler {
  return async (nodeRequest, nodeResponse) => {
    const response = await respond(server, nodeRequest);
    nodeResponse.statusCode = response.status;
    response.headers.forEach((value, name) => {
      nodeResponse.setHeader(name, value);
    });
    nodeResponse.end(await response.text());
  };
}

async function respond(
  server: Pick<QuickTixServer, "quickTixHandleRequest">,
  nodeRequest: FrameworkRequest,
): Promise<Response> {
  try {
    return await server.quickTixHandleRequest(await toWebRequest(nodeRequest));
  } catch (error) {
    const { code, message, httpStatus } =
      error instanceof QuickTixError
        ? error
        : {
            code: "invalid_input",
            message: "The request could not be read",
            httpStatus: QUICKTIX_HTTP_STATUS.badRequest,
          };
    return quickTixJsonResponse(httpStatus, { error: { code, message } });
  }
}

async function toWebRequest(nodeRequest: FrameworkRequest): Promise<Request> {
  const method = nodeRequest.method ?? "GET";
  // Frameworks strip the mount path from `url` but keep it in `originalUrl`.
  const path = nodeRequest.originalUrl ?? nodeRequest.url ?? "/";
  const hasBody = method !== "GET" && method !== "HEAD";
  return new Request(`http://localhost${path}`, {
    method,
    headers: toWebHeaders(nodeRequest),
    ...(hasBody && { body: await readBody(nodeRequest) }),
  });
}

function toWebHeaders(nodeRequest: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(nodeRequest.headers)) {
    if (value === undefined || name.startsWith(":")) continue;
    for (const item of [value].flat()) headers.append(name, item);
  }
  return headers;
}

async function readBody(nodeRequest: FrameworkRequest): Promise<string> {
  // A body parser may have consumed the stream already.
  if (nodeRequest.body !== undefined) {
    return typeof nodeRequest.body === "string"
      ? nodeRequest.body
      : JSON.stringify(nodeRequest.body);
  }
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  for await (const chunk of nodeRequest as AsyncIterable<Uint8Array>) {
    receivedBytes += chunk.byteLength;
    if (receivedBytes > QUICKTIX_MAX_REQUEST_BODY_BYTES) {
      throw quickTixPayloadTooLargeError();
    }
    chunks.push(chunk);
  }
  return new Blob(chunks as BlobPart[]).text();
}
