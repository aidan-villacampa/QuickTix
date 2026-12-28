import {
  TIXFIX_ANONYMOUS_ID_HEADER,
  TIXFIX_HTTP_STATUS,
} from "../shared/tixFixConstants";
import { TixFixError, tixFixIsErrorCode } from "../shared/TixFixError";
import { tixFixIsPlainRecord, tixFixToJsonObject } from "../shared/tixFixJson";
import type {
  TixFixTransport,
  TixFixTransportRequest,
  TixFixTransportResponse,
} from "./tixFixClientTypes";

/** A rejected request, with whether sending it again could succeed. */
export class TixFixRequestError extends TixFixError {
  readonly isRetryable: boolean;

  constructor(
    code: TixFixError["code"],
    message: string,
    isRetryable: boolean,
    options?: ErrorOptions,
  ) {
    super(code, message, options);
    this.isRetryable = isRetryable;
  }
}

export interface TixFixRequestOptions {
  method: TixFixTransportRequest["method"];
  path: string;
  body?: object;
  isPageClosing?: boolean;
}

export type TixFixRequestSender = <Result>(
  options: TixFixRequestOptions,
) => Promise<Result>;

export function createTixFixRequestSender(
  transport: TixFixTransport,
  getAnonymousId: () => string,
): TixFixRequestSender {
  return async <Result>({
    method,
    path,
    body,
    isPageClosing = false,
  }: TixFixRequestOptions) => {
    const response = await deliver(transport, {
      method,
      path,
      isPageClosing,
      headers: { [TIXFIX_ANONYMOUS_ID_HEADER]: getAnonymousId() },
      // Round-tripping drops undefined fields without truncating the content.
      body: body ? (JSON.parse(JSON.stringify(body)) as never) : null,
    });
    if (response.status >= TIXFIX_HTTP_STATUS.badRequest) {
      throw toRequestError(response);
    }
    return response.body as Result;
  };
}

async function deliver(
  transport: TixFixTransport,
  request: TixFixTransportRequest,
): Promise<TixFixTransportResponse> {
  try {
    return await transport(request);
  } catch (cause) {
    throw new TixFixRequestError(
      "request_failed",
      "TixFix could not reach the server",
      true,
      { cause },
    );
  }
}

function toRequestError({
  status,
  body,
}: TixFixTransportResponse): TixFixRequestError {
  const payload = tixFixIsPlainRecord(body) ? body["error"] : null;
  const { code, message } = tixFixToJsonObject(payload);
  const isRetryable =
    status >= TIXFIX_HTTP_STATUS.internalError ||
    status === TIXFIX_HTTP_STATUS.tooManyRequests;
  return new TixFixRequestError(
    tixFixIsErrorCode(code) ? code : "request_failed",
    typeof message === "string" ? message : `Request failed (${status})`,
    isRetryable,
  );
}
