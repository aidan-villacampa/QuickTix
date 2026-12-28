import type { IncomingMessage, ServerResponse } from "node:http";

import {
  TIXFIX_HTTP_STATUS,
  TIXFIX_MAX_REQUEST_BODY_BYTES,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import type { TixFixServer } from "./createTixFixServer";
import { tixFixPayloadTooLargeError } from "./tixFixRequestBody";
import { tixFixJsonResponse } from "./tixFixRequestHandler";

/** Fields that Express-style frameworks add to Node's request. */
type FrameworkRequest = IncomingMessage & {
  originalUrl?: string;
  body?: unknown;
};

export type TixFixNodeHttpHandler = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void>;

/** Adapts the request handler to Node's `http` server and Express-style apps. */
export function createTixFixNodeHttpHandler(
  server: Pick<TixFixServer, "tixFixHandleRequest">,
): TixFixNodeHttpHandler {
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
  server: Pick<TixFixServer, "tixFixHandleRequest">,
  nodeRequest: FrameworkRequest,
): Promise<Response> {
  try {
    return await server.tixFixHandleRequest(await toWebRequest(nodeRequest));
  } catch (error) {
    const { code, message, httpStatus } =
      error instanceof TixFixError
        ? error
        : {
            code: "invalid_input",
            message: "The request could not be read",
            httpStatus: TIXFIX_HTTP_STATUS.badRequest,
          };
    return tixFixJsonResponse(httpStatus, { error: { code, message } });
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
    if (receivedBytes > TIXFIX_MAX_REQUEST_BODY_BYTES) {
      throw tixFixPayloadTooLargeError();
    }
    chunks.push(chunk);
  }
  return new Blob(chunks as BlobPart[]).text();
}
