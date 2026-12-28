import {
  QUICKTIX_MAX_BODY_LENGTH,
  QUICKTIX_MAX_IDENTIFIER_LENGTH,
  QUICKTIX_MAX_NAME_LENGTH,
  QUICKTIX_MAX_TAG_LENGTH,
  QUICKTIX_MAX_TAGS_PER_TICKET,
  QUICKTIX_MAX_TITLE_LENGTH,
  QUICKTIX_MAX_URL_LENGTH,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import {
  quickTixCleanText,
  quickTixIsPlainRecord,
  quickTixToJsonObject,
} from "../shared/quickTixJson";
import {
  quickTixRedactJsonObject,
  quickTixRedactText,
} from "../shared/quickTixRedaction";
import {
  QUICKTIX_COMMENT_VISIBILITIES,
  QUICKTIX_LOG_EVENT_KINDS,
  QUICKTIX_TICKET_PRIORITIES,
  QUICKTIX_TICKET_SEVERITIES,
  QUICKTIX_TICKET_STATUSES,
  type QuickTixAddAttachmentInput,
  type QuickTixAddCommentInput,
  type QuickTixErrorDetails,
  type QuickTixLogEventInput,
  type QuickTixSubmitTicketInput,
  type QuickTixTicketChanges,
} from "../shared/quickTixTypes";

type FieldValidator = (value: unknown, field: string) => unknown;

const TICKET_CHANGE_VALIDATORS: Record<
  keyof QuickTixTicketChanges,
  FieldValidator
> = {
  title: (value, field) => requireText(value, field, QUICKTIX_MAX_TITLE_LENGTH),
  status: (value, field) =>
    quickTixRequireOneOf(value, QUICKTIX_TICKET_STATUSES, field),
  priority: (value, field) =>
    quickTixRequireOneOf(value, QUICKTIX_TICKET_PRIORITIES, field),
  severity: (value, field) =>
    quickTixRequireOneOf(value, QUICKTIX_TICKET_SEVERITIES, field),
  assigneeId: (value, field) =>
    value === null ? null : quickTixRequireIdentifier(value, field),
  category: (value, field) => optionalName(value, field),
  tags: (value) => requireTags(value),
  externalIssueUrl: (value, field) =>
    value === null ? null : requireWebUrl(value, field),
};

export function quickTixRequireRecord(
  value: unknown,
  field: string,
): Record<string, unknown> {
  if (quickTixIsPlainRecord(value)) return value;
  throw invalidInput(`${field} must be an object`);
}

export function quickTixRequireIdentifier(
  value: unknown,
  field: string,
): string {
  return requireText(value, field, QUICKTIX_MAX_IDENTIFIER_LENGTH);
}

export function quickTixRequireOneOf<Option extends string>(
  value: unknown,
  options: readonly Option[],
  field: string,
): Option {
  const match = options.find((option) => option === value);
  if (match !== undefined) return match;
  throw invalidInput(`${field} must be one of: ${options.join(", ")}`);
}

/** Validates a timestamp and normalises it to ISO 8601 UTC. */
export function quickTixRequireTimestamp(
  value: unknown,
  field: string,
): string {
  const parsed = typeof value === "string" ? new Date(value) : null;
  if (parsed && !Number.isNaN(parsed.getTime())) return parsed.toISOString();
  throw invalidInput(`${field} must be an ISO 8601 timestamp`);
}

export function quickTixValidateLogEvent(
  value: unknown,
): QuickTixLogEventInput {
  const event = quickTixRequireRecord(value, "event");
  const sessionId = event["sessionId"] ?? null;
  return {
    eventId: quickTixRequireIdentifier(event["eventId"], "eventId"),
    sessionId:
      sessionId === null
        ? null
        : quickTixRequireIdentifier(sessionId, "sessionId"),
    kind: quickTixRequireOneOf(event["kind"], QUICKTIX_LOG_EVENT_KINDS, "kind"),
    name: requireText(event["name"], "name", QUICKTIX_MAX_NAME_LENGTH),
    data: quickTixToJsonObject(event["data"]),
    occurredAt: quickTixRequireTimestamp(event["occurredAt"], "occurredAt"),
  };
}

export function quickTixValidateTicketInput(
  value: unknown,
): Required<QuickTixSubmitTicketInput> {
  const input = quickTixRequireRecord(value, "ticket");
  const { title, description, priority, severity, category, tags } = input;
  return {
    title: requireRedactedText(title, "title", QUICKTIX_MAX_TITLE_LENGTH),
    description: requireRedactedText(
      description,
      "description",
      QUICKTIX_MAX_BODY_LENGTH,
    ),
    priority: quickTixRequireOneOf(
      priority ?? "normal",
      QUICKTIX_TICKET_PRIORITIES,
      "priority",
    ),
    severity: quickTixRequireOneOf(
      severity ?? "minor",
      QUICKTIX_TICKET_SEVERITIES,
      "severity",
    ),
    category: optionalName(category, "category"),
    tags: requireTags(tags ?? []),
    environment: quickTixValidateEnvironment(input["environment"]),
  };
}

export function quickTixValidateEnvironment(
  value: unknown,
): Required<QuickTixSubmitTicketInput>["environment"] {
  return quickTixRedactJsonObject(quickTixToJsonObject(value));
}

/** Rejects unknown fields so that a typo never silently does nothing. */
export function quickTixValidateTicketChanges(
  value: unknown,
): QuickTixTicketChanges {
  const changes = quickTixRequireRecord(value, "changes");
  const validated = Object.entries(changes)
    .filter(([, fieldValue]) => fieldValue !== undefined)
    .map(([field, fieldValue]) => {
      if (!isTicketChangeField(field)) {
        throw invalidInput(`${field} is not a ticket field that can change`);
      }
      return [field, TICKET_CHANGE_VALIDATORS[field](fieldValue, field)];
    });
  return Object.fromEntries(validated) as QuickTixTicketChanges;
}

export function quickTixValidateCommentInput(
  value: unknown,
): Required<QuickTixAddCommentInput> {
  const input = quickTixRequireRecord(value, "comment");
  return {
    body: requireRedactedText(input["body"], "body", QUICKTIX_MAX_BODY_LENGTH),
    visibility: quickTixRequireOneOf(
      input["visibility"] ?? "public",
      QUICKTIX_COMMENT_VISIBILITIES,
      "visibility",
    ),
  };
}

export function quickTixValidateAttachmentInput(
  value: unknown,
): QuickTixAddAttachmentInput {
  const input = quickTixRequireRecord(value, "attachment");
  const sizeBytes = input["sizeBytes"];
  if (!Number.isSafeInteger(sizeBytes) || (sizeBytes as number) < 0) {
    throw invalidInput("sizeBytes must be a whole number of zero or more");
  }
  return {
    fileName: requireText(
      input["fileName"],
      "fileName",
      QUICKTIX_MAX_NAME_LENGTH,
    ),
    contentType: requireText(
      input["contentType"],
      "contentType",
      QUICKTIX_MAX_NAME_LENGTH,
    ),
    sizeBytes: sizeBytes as number,
    url: requireWebUrl(input["url"], "url"),
  };
}

/** Error text is truncated, not rejected: a long stack must still be reported. */
export function quickTixValidateErrorDetails(
  value: unknown,
): QuickTixErrorDetails {
  const error = quickTixRequireRecord(value, "error");
  const { name, message, stack } = error;
  if (typeof name !== "string" || typeof message !== "string") {
    throw invalidInput("error.name and error.message must be strings");
  }
  return quickTixRedactErrorDetails({
    name,
    message,
    stack: typeof stack === "string" ? stack : null,
  });
}

export function quickTixRedactErrorDetails(
  error: QuickTixErrorDetails,
): QuickTixErrorDetails {
  const redact = (text: string) =>
    quickTixRedactText(
      quickTixCleanText(text.slice(0, QUICKTIX_MAX_BODY_LENGTH)),
    );
  return {
    name: quickTixCleanText(error.name.slice(0, QUICKTIX_MAX_NAME_LENGTH)),
    message: redact(error.message),
    stack: error.stack === null ? null : redact(error.stack),
  };
}

function invalidInput(message: string): QuickTixError {
  return new QuickTixError("invalid_input", message);
}

function isTicketChangeField(
  field: string,
): field is keyof QuickTixTicketChanges {
  return Object.hasOwn(TICKET_CHANGE_VALIDATORS, field);
}

function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw invalidInput(`${field} must be a non-empty string`);
  }
  if (value.length > maxLength) {
    throw invalidInput(`${field} must be at most ${maxLength} characters`);
  }
  return quickTixCleanText(value);
}

function requireRedactedText(
  value: unknown,
  field: string,
  maxLength: number,
): string {
  return quickTixRedactText(requireText(value, field, maxLength).trim());
}

function optionalName(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return requireText(value, field, QUICKTIX_MAX_NAME_LENGTH);
}

function requireTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > QUICKTIX_MAX_TAGS_PER_TICKET) {
    throw invalidInput(
      `tags must be a list of at most ${QUICKTIX_MAX_TAGS_PER_TICKET} strings`,
    );
  }
  const tags = value.map((tag) =>
    requireText(tag, "tag", QUICKTIX_MAX_TAG_LENGTH).trim(),
  );
  return [...new Set(tags)];
}

/** Rejects schemes such as `javascript:` that would run when a UI links them. */
function requireWebUrl(value: unknown, field: string): string {
  const url = requireText(value, field, QUICKTIX_MAX_URL_LENGTH);
  const isRootRelative = /^\/(?![/\\])/.test(url);
  const isAbsoluteWebUrl = /^https?:\/\//i.test(url) && URL.canParse(url);
  if (isRootRelative || isAbsoluteWebUrl) return url;
  throw invalidInput(`${field} must be an http(s) or root-relative URL`);
}
