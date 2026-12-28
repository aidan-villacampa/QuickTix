import {
  QUICKTIX_ANONYMOUS_ID_HEADER,
  QUICKTIX_HTTP_STATUS,
} from "../shared/quickTixConstants";
import { QuickTixError, quickTixIsErrorCode } from "../shared/QuickTixError";
import {
  quickTixIsPlainRecord,
  quickTixToJsonObject,
} from "../shared/quickTixJson";
import type {
  QuickTixTransport,
  QuickTixTransportRequest,
  QuickTixTransportResponse,
} from "./quickTixClientTypes";

/** A rejected request, with whether sending it again could succeed. */
export class QuickTixRequestError extends QuickTixError {
  readonly isRetryable: boolean;

  constructor(
    code: QuickTixError["code"],
    message: string,
    isRetryable: boolean,
    options?: ErrorOptions,
  ) {
    super(code, message, options);
    this.isRetryable = isRetryable;
  }
}

export interface QuickTixRequestOptions {
  method: QuickTixTransportRequest["method"];
  path: string;
  body?: object;
  isPageClosing?: boolean;
}

export type QuickTixRequestSender = <Result>(
  options: QuickTixRequestOptions,
) => Promise<Result>;

export function createQuickTixRequestSender(
  transport: QuickTixTransport,
  getAnonymousId: () => string,
): QuickTixRequestSender {
  return async <Result>({
    method,
    path,
    body,
    isPageClosing = false,
  }: QuickTixRequestOptions) => {
    const response = await deliver(transport, {
      method,
      path,
      isPageClosing,
      headers: { [QUICKTIX_ANONYMOUS_ID_HEADER]: getAnonymousId() },
      // Round-tripping drops undefined fields without truncating the content.
      body: body ? (JSON.parse(JSON.stringify(body)) as never) : null,
    });
    if (response.status >= QUICKTIX_HTTP_STATUS.badRequest) {
      throw toRequestError(response);
    }
    return response.body as Result;
  };
}

async function deliver(
  transport: QuickTixTransport,
  request: QuickTixTransportRequest,
): Promise<QuickTixTransportResponse> {
  try {
    return await transport(request);
  } catch (cause) {
    throw new QuickTixRequestError(
      "request_failed",
      "QuickTix could not reach the server",
      true,
      { cause },
    );
  }
}

function toRequestError({
  status,
  body,
}: QuickTixTransportResponse): QuickTixRequestError {
  const payload = quickTixIsPlainRecord(body) ? body["error"] : null;
  const { code, message } = quickTixToJsonObject(payload);
  const isRetryable =
    status >= QUICKTIX_HTTP_STATUS.internalError ||
    status === QUICKTIX_HTTP_STATUS.tooManyRequests;
  return new QuickTixRequestError(
    quickTixIsErrorCode(code) ? code : "request_failed",
    typeof message === "string" ? message : `Request failed (${status})`,
    isRetryable,
  );
}
