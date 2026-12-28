export const TIXFIX_MILLISECONDS_PER_SECOND = 1_000;
export const TIXFIX_MILLISECONDS_PER_MINUTE = 60_000;
export const TIXFIX_MILLISECONDS_PER_DAY = 86_400_000;

export const TIXFIX_DEFAULT_ENDPOINT = "/api/tixfix";
export const TIXFIX_ANONYMOUS_ID_HEADER = "x-tixfix-anonymous-id";
export const TIXFIX_ANONYMOUS_ID_STORAGE_KEY = "tixfix:anonymous-id";
export const TIXFIX_SESSION_ID_STORAGE_KEY = "tixfix:session-id";
export const TIXFIX_JSON_CONTENT_TYPE = "application/json";

export const TIXFIX_ROUTE_LOG_EVENTS = "log-events";
export const TIXFIX_ROUTE_ERROR_REPORTS = "error-reports";
export const TIXFIX_ROUTE_IDENTITY = "identity";
export const TIXFIX_ROUTE_TICKETS = "tickets";
export const TIXFIX_ROUTE_COMMENTS = "comments";
export const TIXFIX_ROUTE_ATTACHMENTS = "attachments";

export const TIXFIX_TABLE_LOG_EVENTS = "tixfix_log_events";
export const TIXFIX_TABLE_TICKETS = "tixfix_tickets";
export const TIXFIX_TABLE_TICKET_TRAIL_EVENTS = "tixfix_ticket_trail_events";
export const TIXFIX_TABLE_TICKET_COMMENTS = "tixfix_ticket_comments";
export const TIXFIX_TABLE_TICKET_ATTACHMENTS = "tixfix_ticket_attachments";
export const TIXFIX_TABLE_TICKET_HISTORY = "tixfix_ticket_history";
export const TIXFIX_TABLE_IDENTITY_LINKS = "tixfix_identity_links";

export const TIXFIX_DEFAULT_LOOKBACK_MAX_EVENTS = 200;
export const TIXFIX_DEFAULT_LOOKBACK_MAX_AGE_MINUTES = 30;
export const TIXFIX_DEFAULT_RETENTION_LOG_DAYS = 30;
export const TIXFIX_DEFAULT_TICKET_PAGE_SIZE = 25;
export const TIXFIX_MAX_TICKET_PAGE_SIZE = 100;

export const TIXFIX_MAX_REQUEST_BODY_BYTES = 1_048_576;
export const TIXFIX_MAX_EVENTS_PER_BATCH = 200;
export const TIXFIX_MAX_IDENTIFIER_LENGTH = 191;
export const TIXFIX_MAX_NAME_LENGTH = 200;
export const TIXFIX_MAX_TITLE_LENGTH = 300;
export const TIXFIX_MAX_BODY_LENGTH = 20_000;
export const TIXFIX_MAX_URL_LENGTH = 2_048;
export const TIXFIX_MAX_TAGS_PER_TICKET = 50;
export const TIXFIX_MAX_TAG_LENGTH = 100;

export const TIXFIX_STORAGE_INSERT_CHUNK_SIZE = 500;
export const TIXFIX_STORAGE_READ_PAGE_SIZE = 1_000;
export const TIXFIX_MAX_STORAGE_WRITE_ATTEMPTS = 20;
export const TIXFIX_MONGODB_DUPLICATE_KEY_CODE = 11_000;

export const TIXFIX_MAX_JSON_DEPTH = 6;
export const TIXFIX_MAX_JSON_ENTRIES = 100;
export const TIXFIX_MAX_JSON_STRING_LENGTH = 8_000;
export const TIXFIX_TRUNCATED_VALUE = "[TRUNCATED]";
export const TIXFIX_REDACTED_VALUE = "[REDACTED]";

export const TIXFIX_MIN_CARD_DIGITS = 13;
export const TIXFIX_MAX_CARD_DIGITS = 19;
export const TIXFIX_LUHN_MODULUS = 10;
export const TIXFIX_LUHN_DOUBLED_DIGIT_LIMIT = 9;

export const TIXFIX_FINGERPRINT_STACK_FRAMES = 3;
export const TIXFIX_MAX_DUPLICATE_RESOLUTION_ATTEMPTS = 3;

export const TIXFIX_UUID_BYTE_LENGTH = 16;
export const TIXFIX_HEX_RADIX = 16;
export const TIXFIX_HEX_BYTE_WIDTH = 2;
export const TIXFIX_UUID_VERSION_BYTE_INDEX = 6;
export const TIXFIX_UUID_VERSION_MASK = 0x0f;
export const TIXFIX_UUID_VERSION_BITS = 0x40;
export const TIXFIX_UUID_VARIANT_BYTE_INDEX = 8;
export const TIXFIX_UUID_VARIANT_MASK = 0x3f;
export const TIXFIX_UUID_VARIANT_BITS = 0x80;

export const TIXFIX_HTTP_STATUS = {
  ok: 200,
  created: 201,
  accepted: 202,
  noContent: 204,
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  conflict: 409,
  payloadTooLarge: 413,
  unsupportedMediaType: 415,
  tooManyRequests: 429,
  internalError: 500,
  badGateway: 502,
} as const;

export const TIXFIX_GITHUB_DEFAULT_API_URL = "https://api.github.com";
export const TIXFIX_GITHUB_API_VERSION = "2022-11-28";
export const TIXFIX_GITHUB_MAX_TITLE_LENGTH = 256;
export const TIXFIX_GITHUB_REQUEST_TIMEOUT_MILLISECONDS = 10_000;

export const TIXFIX_DEFAULT_FLUSH_INTERVAL_MILLISECONDS = 5_000;
export const TIXFIX_MAX_FLUSH_RETRY_MILLISECONDS = 60_000;
export const TIXFIX_FLUSH_BACKOFF_FACTOR = 2;
export const TIXFIX_CLIENT_FLUSH_BATCH_SIZE = 50;
export const TIXFIX_DEFAULT_CLIENT_MAX_BUFFERED_EVENTS = 500;
export const TIXFIX_CLIENT_ERROR_REPORT_COOLDOWN_MILLISECONDS = 60_000;
export const TIXFIX_CLIENT_MAX_TRACKED_ERROR_REPORTS = 100;
export const TIXFIX_MAX_ELEMENT_LABEL_LENGTH = 80;
export const TIXFIX_IGNORE_ATTRIBUTE = "data-tixfix-ignore";
