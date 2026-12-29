export const QUICKTIX_MILLISECONDS_PER_SECOND = 1_000;
export const QUICKTIX_MILLISECONDS_PER_MINUTE = 60_000;
export const QUICKTIX_MILLISECONDS_PER_DAY = 86_400_000;

export const QUICKTIX_DEFAULT_ENDPOINT = "/api/quicktix";
export const QUICKTIX_ANONYMOUS_ID_HEADER = "x-quicktix-anonymous-id";
export const QUICKTIX_ANONYMOUS_ID_STORAGE_KEY = "quicktix:anonymous-id";
export const QUICKTIX_SESSION_ID_STORAGE_KEY = "quicktix:session-id";
export const QUICKTIX_JSON_CONTENT_TYPE = "application/json";

export const QUICKTIX_ROUTE_LOG_EVENTS = "log-events";
export const QUICKTIX_ROUTE_ERROR_REPORTS = "error-reports";
export const QUICKTIX_ROUTE_IDENTITY = "identity";
export const QUICKTIX_ROUTE_TICKETS = "tickets";
export const QUICKTIX_ROUTE_COMMENTS = "comments";
export const QUICKTIX_ROUTE_ATTACHMENTS = "attachments";

export const QUICKTIX_TABLE_LOG_EVENTS = "quicktix_log_events";
export const QUICKTIX_TABLE_TICKETS = "quicktix_tickets";
export const QUICKTIX_TABLE_TICKET_TRAIL_EVENTS =
  "quicktix_ticket_trail_events";
export const QUICKTIX_TABLE_TICKET_COMMENTS = "quicktix_ticket_comments";
export const QUICKTIX_TABLE_TICKET_ATTACHMENTS = "quicktix_ticket_attachments";
export const QUICKTIX_TABLE_TICKET_HISTORY = "quicktix_ticket_history";
export const QUICKTIX_TABLE_IDENTITY_LINKS = "quicktix_identity_links";

export const QUICKTIX_DEFAULT_LOOKBACK_MAX_EVENTS = 200;
export const QUICKTIX_DEFAULT_LOOKBACK_MAX_AGE_MINUTES = 30;
export const QUICKTIX_DEFAULT_RETENTION_LOG_DAYS = 30;
export const QUICKTIX_DEFAULT_TICKET_PAGE_SIZE = 25;
export const QUICKTIX_MAX_TICKET_PAGE_SIZE = 100;

export const QUICKTIX_MAX_REQUEST_BODY_BYTES = 1_048_576;
export const QUICKTIX_MAX_EVENTS_PER_BATCH = 200;
export const QUICKTIX_MAX_IDENTIFIER_LENGTH = 191;
export const QUICKTIX_MAX_NAME_LENGTH = 200;
export const QUICKTIX_MAX_TITLE_LENGTH = 300;
export const QUICKTIX_MAX_BODY_LENGTH = 20_000;
export const QUICKTIX_MAX_URL_LENGTH = 2_048;
export const QUICKTIX_MAX_TAGS_PER_TICKET = 50;
export const QUICKTIX_MAX_TAG_LENGTH = 100;

export const QUICKTIX_STORAGE_INSERT_CHUNK_SIZE = 500;
export const QUICKTIX_STORAGE_READ_PAGE_SIZE = 1_000;
export const QUICKTIX_MAX_STORAGE_WRITE_ATTEMPTS = 20;
export const QUICKTIX_MONGODB_DUPLICATE_KEY_CODE = 11_000;

export const QUICKTIX_MAX_JSON_DEPTH = 6;
export const QUICKTIX_MAX_JSON_ENTRIES = 100;
export const QUICKTIX_MAX_JSON_STRING_LENGTH = 8_000;
export const QUICKTIX_TRUNCATED_VALUE = "[TRUNCATED]";
export const QUICKTIX_REDACTED_VALUE = "[REDACTED]";
/** Extra text read before truncating, so that a cut cannot hide a secret. */
export const QUICKTIX_REDACTION_LOOKAHEAD_LENGTH = 4_000;

export const QUICKTIX_MIN_CARD_DIGITS = 13;
export const QUICKTIX_MAX_CARD_DIGITS = 19;
export const QUICKTIX_LUHN_MODULUS = 10;
export const QUICKTIX_LUHN_DOUBLED_DIGIT_LIMIT = 9;

export const QUICKTIX_FINGERPRINT_STACK_FRAMES = 3;
export const QUICKTIX_MAX_DUPLICATE_RESOLUTION_ATTEMPTS = 3;
export const QUICKTIX_MAX_TICKET_UPDATE_ATTEMPTS = 10;

export const QUICKTIX_UUID_BYTE_LENGTH = 16;
export const QUICKTIX_HEX_RADIX = 16;
export const QUICKTIX_HEX_BYTE_WIDTH = 2;
export const QUICKTIX_UUID_VERSION_BYTE_INDEX = 6;
export const QUICKTIX_UUID_VERSION_MASK = 0x0f;
export const QUICKTIX_UUID_VERSION_BITS = 0x40;
export const QUICKTIX_UUID_VARIANT_BYTE_INDEX = 8;
export const QUICKTIX_UUID_VARIANT_MASK = 0x3f;
export const QUICKTIX_UUID_VARIANT_BITS = 0x80;

export const QUICKTIX_HTTP_STATUS = {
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

export const QUICKTIX_GITHUB_DEFAULT_API_URL = "https://api.github.com";
export const QUICKTIX_GITHUB_API_VERSION = "2022-11-28";
export const QUICKTIX_GITHUB_MAX_TITLE_LENGTH = 256;
export const QUICKTIX_GITHUB_REQUEST_TIMEOUT_MILLISECONDS = 10_000;

export const QUICKTIX_DEFAULT_FLUSH_INTERVAL_MILLISECONDS = 5_000;
export const QUICKTIX_MAX_FLUSH_RETRY_MILLISECONDS = 60_000;
export const QUICKTIX_FLUSH_BACKOFF_FACTOR = 2;
export const QUICKTIX_CLIENT_FLUSH_BATCH_SIZE = 50;
export const QUICKTIX_CLIENT_MAX_BATCH_BYTES = 524_288;
/** Browsers refuse more than 64 KiB in total while a page closes. */
export const QUICKTIX_CLIENT_PAGE_CLOSE_BYTES = 60_000;
/** Room for everything in a request besides its events. */
export const QUICKTIX_CLIENT_REQUEST_OVERHEAD_BYTES = 4_096;
export const QUICKTIX_REFUSED_BATCH_DIVISOR = 2;
export const QUICKTIX_DEFAULT_CLIENT_MAX_BUFFERED_EVENTS = 500;
export const QUICKTIX_CLIENT_ERROR_REPORT_COOLDOWN_MILLISECONDS = 60_000;
export const QUICKTIX_CLIENT_MAX_TRACKED_ERROR_REPORTS = 100;
export const QUICKTIX_MAX_ELEMENT_LABEL_LENGTH = 80;
export const QUICKTIX_IGNORE_ATTRIBUTE = "data-quicktix-ignore";
