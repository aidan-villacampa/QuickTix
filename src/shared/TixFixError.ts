import { TIXFIX_HTTP_STATUS } from "./tixFixConstants";

export type TixFixErrorCode =
  | "invalid_input"
  | "invalid_configuration"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "method_not_allowed"
  | "payload_too_large"
  | "unsupported_media_type"
  | "storage_failure"
  | "external_service_failure"
  | "request_failed";

const TIXFIX_STATUS_BY_ERROR_CODE: Record<TixFixErrorCode, number> = {
  invalid_input: TIXFIX_HTTP_STATUS.badRequest,
  invalid_configuration: TIXFIX_HTTP_STATUS.internalError,
  forbidden: TIXFIX_HTTP_STATUS.forbidden,
  not_found: TIXFIX_HTTP_STATUS.notFound,
  conflict: TIXFIX_HTTP_STATUS.conflict,
  method_not_allowed: TIXFIX_HTTP_STATUS.methodNotAllowed,
  payload_too_large: TIXFIX_HTTP_STATUS.payloadTooLarge,
  unsupported_media_type: TIXFIX_HTTP_STATUS.unsupportedMediaType,
  storage_failure: TIXFIX_HTTP_STATUS.internalError,
  external_service_failure: TIXFIX_HTTP_STATUS.badGateway,
  request_failed: TIXFIX_HTTP_STATUS.badGateway,
};

/** Every failure TixFix raises on purpose. Branch on `code`, not on `message`. */
export class TixFixError extends Error {
  override readonly name = "TixFixError";
  readonly code: TixFixErrorCode;

  constructor(code: TixFixErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }

  get httpStatus(): number {
    return TIXFIX_STATUS_BY_ERROR_CODE[this.code];
  }
}

export function tixFixIsErrorCode(value: unknown): value is TixFixErrorCode {
  return (
    typeof value === "string" &&
    Object.hasOwn(TIXFIX_STATUS_BY_ERROR_CODE, value)
  );
}
