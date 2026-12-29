import { QUICKTIX_HTTP_STATUS } from "./quickTixConstants";

export type QuickTixErrorCode =
  | "invalid_input"
  | "invalid_configuration"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "method_not_allowed"
  | "payload_too_large"
  | "unsupported_media_type"
  | "rate_limited"
  | "storage_failure"
  | "external_service_failure"
  | "request_failed";

const QUICKTIX_STATUS_BY_ERROR_CODE: Record<QuickTixErrorCode, number> = {
  invalid_input: QUICKTIX_HTTP_STATUS.badRequest,
  invalid_configuration: QUICKTIX_HTTP_STATUS.internalError,
  forbidden: QUICKTIX_HTTP_STATUS.forbidden,
  not_found: QUICKTIX_HTTP_STATUS.notFound,
  conflict: QUICKTIX_HTTP_STATUS.conflict,
  method_not_allowed: QUICKTIX_HTTP_STATUS.methodNotAllowed,
  payload_too_large: QUICKTIX_HTTP_STATUS.payloadTooLarge,
  unsupported_media_type: QUICKTIX_HTTP_STATUS.unsupportedMediaType,
  rate_limited: QUICKTIX_HTTP_STATUS.tooManyRequests,
  storage_failure: QUICKTIX_HTTP_STATUS.internalError,
  external_service_failure: QUICKTIX_HTTP_STATUS.badGateway,
  request_failed: QUICKTIX_HTTP_STATUS.badGateway,
};

/** Every failure QuickTix raises on purpose. Branch on `code`, not on `message`. */
export class QuickTixError extends Error {
  override readonly name = "QuickTixError";
  readonly code: QuickTixErrorCode;

  constructor(
    code: QuickTixErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.code = code;
  }

  get httpStatus(): number {
    return QUICKTIX_STATUS_BY_ERROR_CODE[this.code];
  }
}

export function quickTixIsErrorCode(
  value: unknown,
): value is QuickTixErrorCode {
  return (
    typeof value === "string" &&
    Object.hasOwn(QUICKTIX_STATUS_BY_ERROR_CODE, value)
  );
}
