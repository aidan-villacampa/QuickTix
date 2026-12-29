import {
  QUICKTIX_ANONYMOUS_ID_HEADER,
  QUICKTIX_HTTP_STATUS,
} from "../shared/quickTixConstants";
import {
  QuickTixError,
  type QuickTixErrorCode,
  quickTixIsErrorCode,
} from "../shared/QuickTixError";
import {
  quickTixIsPlainRecord,
  quickTixToJsonObject,
} from "../shared/quickTixJson";
import type {
  QuickTixBrowserIdentity,
  QuickTixOwner,
} from "./quickTixBrowserIdentity";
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
  /** Whose request it is. It fails once someone else is using the browser. */
  owner?: QuickTixOwner;
}

export type QuickTixRequestSender = <Result>(
  options: QuickTixRequestOptions,
) => Promise<Result>;

export function createQuickTixRequestSender(
  transport: QuickTixTransport,
  identity: QuickTixBrowserIdentity,
): QuickTixRequestSender {
  return async <Result>({
    method,
    path,
    body,
    isPageClosing = false,
    owner,
  }: QuickTixRequestOptions) => {
    const { anonymousId, userId } = identity.getOwner();
    if (owner && owner.anonymousId !== anonymousId) throw identityChanged();
    // Lets the server refuse the request if its session belongs to someone else
    // by now. The server only compares the user; it never grants access.
    const expectedUserId = owner && (userId ?? undefined);
    const content = body && { ...body, expectedUserId };
    const response = await deliver(transport, {
      method,
      path,
      isPageClosing,
      headers: { [QUICKTIX_ANONYMOUS_ID_HEADER]: anonymousId },
      // Round-tripping drops undefined fields without truncating the content.
      body: content ? (JSON.parse(JSON.stringify(content)) as never) : null,
    });
    if (response.status >= QUICKTIX_HTTP_STATUS.badRequest) {
      throw toRequestError(response);
    }
    return response.body as Result;
  };
}

function identityChanged(): QuickTixRequestError {
  return new QuickTixRequestError(
    "conflict",
    "The visitor changed before the request was sent",
    false,
  );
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
    quickTixIsErrorCode(code) ? code : inferErrorCode(status),
    typeof message === "string" ? message : `Request failed (${status})`,
    isRetryable,
  );
}

/** A proxy that refuses a large request answers without QuickTix's error code. */
function inferErrorCode(status: number): QuickTixErrorCode {
  return status === QUICKTIX_HTTP_STATUS.payloadTooLarge
    ? "payload_too_large"
    : "request_failed";
}
