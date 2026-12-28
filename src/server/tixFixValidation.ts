import {
  TIXFIX_MAX_BODY_LENGTH,
  TIXFIX_MAX_IDENTIFIER_LENGTH,
  TIXFIX_MAX_NAME_LENGTH,
  TIXFIX_MAX_TAG_LENGTH,
  TIXFIX_MAX_TAGS_PER_TICKET,
  TIXFIX_MAX_TITLE_LENGTH,
  TIXFIX_MAX_URL_LENGTH,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import {
  tixFixCleanText,
  tixFixIsPlainRecord,
  tixFixToJsonObject,
} from "../shared/tixFixJson";
import {
  tixFixRedactJsonObject,
  tixFixRedactText,
} from "../shared/tixFixRedaction";
import {
  TIXFIX_COMMENT_VISIBILITIES,
  TIXFIX_LOG_EVENT_KINDS,
  TIXFIX_TICKET_PRIORITIES,
  TIXFIX_TICKET_SEVERITIES,
  TIXFIX_TICKET_STATUSES,
  type TixFixAddAttachmentInput,
  type TixFixAddCommentInput,
  type TixFixErrorDetails,
  type TixFixLogEventInput,
  type TixFixSubmitTicketInput,
  type TixFixTicketChanges,
} from "../shared/tixFixTypes";

type FieldValidator = (value: unknown, field: string) => unknown;

const TICKET_CHANGE_VALIDATORS: Record<
  keyof TixFixTicketChanges,
  FieldValidator
> = {
  title: (value, field) => requireText(value, field, TIXFIX_MAX_TITLE_LENGTH),
  status: (value, field) =>
    tixFixRequireOneOf(value, TIXFIX_TICKET_STATUSES, field),
  priority: (value, field) =>
    tixFixRequireOneOf(value, TIXFIX_TICKET_PRIORITIES, field),
  severity: (value, field) =>
    tixFixRequireOneOf(value, TIXFIX_TICKET_SEVERITIES, field),
  assigneeId: (value, field) =>
    value === null ? null : tixFixRequireIdentifier(value, field),
  category: (value, field) => optionalName(value, field),
  tags: (value) => requireTags(value),
  externalIssueUrl: (value, field) =>
    value === null ? null : requireWebUrl(value, field),
};

export function tixFixRequireRecord(
  value: unknown,
  field: string,
): Record<string, unknown> {
  if (tixFixIsPlainRecord(value)) return value;
  throw invalidInput(`${field} must be an object`);
}

export function tixFixRequireIdentifier(value: unknown, field: string): string {
  return requireText(value, field, TIXFIX_MAX_IDENTIFIER_LENGTH);
}

export function tixFixRequireOneOf<Option extends string>(
  value: unknown,
  options: readonly Option[],
  field: string,
): Option {
  const match = options.find((option) => option === value);
  if (match !== undefined) return match;
  throw invalidInput(`${field} must be one of: ${options.join(", ")}`);
}

/** Validates a timestamp and normalises it to ISO 8601 UTC. */
export function tixFixRequireTimestamp(value: unknown, field: string): string {
  const parsed = typeof value === "string" ? new Date(value) : null;
  if (parsed && !Number.isNaN(parsed.getTime())) return parsed.toISOString();
  throw invalidInput(`${field} must be an ISO 8601 timestamp`);
}

export function tixFixValidateLogEvent(value: unknown): TixFixLogEventInput {
  const event = tixFixRequireRecord(value, "event");
  const sessionId = event["sessionId"] ?? null;
  return {
    eventId: tixFixRequireIdentifier(event["eventId"], "eventId"),
    sessionId:
      sessionId === null
        ? null
        : tixFixRequireIdentifier(sessionId, "sessionId"),
    kind: tixFixRequireOneOf(event["kind"], TIXFIX_LOG_EVENT_KINDS, "kind"),
    name: requireText(event["name"], "name", TIXFIX_MAX_NAME_LENGTH),
    data: tixFixToJsonObject(event["data"]),
    occurredAt: tixFixRequireTimestamp(event["occurredAt"], "occurredAt"),
  };
}

export function tixFixValidateTicketInput(
  value: unknown,
): Required<TixFixSubmitTicketInput> {
  const input = tixFixRequireRecord(value, "ticket");
  const { title, description, priority, severity, category, tags } = input;
  return {
    title: requireRedactedText(title, "title", TIXFIX_MAX_TITLE_LENGTH),
    description: requireRedactedText(
      description,
      "description",
      TIXFIX_MAX_BODY_LENGTH,
    ),
    priority: tixFixRequireOneOf(
      priority ?? "normal",
      TIXFIX_TICKET_PRIORITIES,
      "priority",
    ),
    severity: tixFixRequireOneOf(
      severity ?? "minor",
      TIXFIX_TICKET_SEVERITIES,
      "severity",
    ),
    category: optionalName(category, "category"),
    tags: requireTags(tags ?? []),
    environment: tixFixValidateEnvironment(input["environment"]),
  };
}

export function tixFixValidateEnvironment(
  value: unknown,
): Required<TixFixSubmitTicketInput>["environment"] {
  return tixFixRedactJsonObject(tixFixToJsonObject(value));
}

/** Rejects unknown fields so that a typo never silently does nothing. */
export function tixFixValidateTicketChanges(
  value: unknown,
): TixFixTicketChanges {
  const changes = tixFixRequireRecord(value, "changes");
  const validated = Object.entries(changes)
    .filter(([, fieldValue]) => fieldValue !== undefined)
    .map(([field, fieldValue]) => {
      if (!isTicketChangeField(field)) {
        throw invalidInput(`${field} is not a ticket field that can change`);
      }
      return [field, TICKET_CHANGE_VALIDATORS[field](fieldValue, field)];
    });
  return Object.fromEntries(validated) as TixFixTicketChanges;
}

export function tixFixValidateCommentInput(
  value: unknown,
): Required<TixFixAddCommentInput> {
  const input = tixFixRequireRecord(value, "comment");
  return {
    body: requireRedactedText(input["body"], "body", TIXFIX_MAX_BODY_LENGTH),
    visibility: tixFixRequireOneOf(
      input["visibility"] ?? "public",
      TIXFIX_COMMENT_VISIBILITIES,
      "visibility",
    ),
  };
}

export function tixFixValidateAttachmentInput(
  value: unknown,
): TixFixAddAttachmentInput {
  const input = tixFixRequireRecord(value, "attachment");
  const sizeBytes = input["sizeBytes"];
  if (!Number.isSafeInteger(sizeBytes) || (sizeBytes as number) < 0) {
    throw invalidInput("sizeBytes must be a whole number of zero or more");
  }
  return {
    fileName: requireText(
      input["fileName"],
      "fileName",
      TIXFIX_MAX_NAME_LENGTH,
    ),
    contentType: requireText(
      input["contentType"],
      "contentType",
      TIXFIX_MAX_NAME_LENGTH,
    ),
    sizeBytes: sizeBytes as number,
    url: requireWebUrl(input["url"], "url"),
  };
}

/** Error text is truncated, not rejected: a long stack must still be reported. */
export function tixFixValidateErrorDetails(value: unknown): TixFixErrorDetails {
  const error = tixFixRequireRecord(value, "error");
  const { name, message, stack } = error;
  if (typeof name !== "string" || typeof message !== "string") {
    throw invalidInput("error.name and error.message must be strings");
  }
  return tixFixRedactErrorDetails({
    name,
    message,
    stack: typeof stack === "string" ? stack : null,
  });
}

export function tixFixRedactErrorDetails(
  error: TixFixErrorDetails,
): TixFixErrorDetails {
  const redact = (text: string) =>
    tixFixRedactText(tixFixCleanText(text.slice(0, TIXFIX_MAX_BODY_LENGTH)));
  return {
    name: tixFixCleanText(error.name.slice(0, TIXFIX_MAX_NAME_LENGTH)),
    message: redact(error.message),
    stack: error.stack === null ? null : redact(error.stack),
  };
}

function invalidInput(message: string): TixFixError {
  return new TixFixError("invalid_input", message);
}

function isTicketChangeField(
  field: string,
): field is keyof TixFixTicketChanges {
  return Object.hasOwn(TICKET_CHANGE_VALIDATORS, field);
}

function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw invalidInput(`${field} must be a non-empty string`);
  }
  if (value.length > maxLength) {
    throw invalidInput(`${field} must be at most ${maxLength} characters`);
  }
  return tixFixCleanText(value);
}

function requireRedactedText(
  value: unknown,
  field: string,
  maxLength: number,
): string {
  return tixFixRedactText(requireText(value, field, maxLength).trim());
}

function optionalName(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return requireText(value, field, TIXFIX_MAX_NAME_LENGTH);
}

function requireTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > TIXFIX_MAX_TAGS_PER_TICKET) {
    throw invalidInput(
      `tags must be a list of at most ${TIXFIX_MAX_TAGS_PER_TICKET} strings`,
    );
  }
  const tags = value.map((tag) =>
    requireText(tag, "tag", TIXFIX_MAX_TAG_LENGTH).trim(),
  );
  return [...new Set(tags)];
}

/** Rejects schemes such as `javascript:` that would run when a UI links them. */
function requireWebUrl(value: unknown, field: string): string {
  const url = requireText(value, field, TIXFIX_MAX_URL_LENGTH);
  const isRootRelative = /^\/(?![/\\])/.test(url);
  const isAbsoluteWebUrl = /^https?:\/\//i.test(url) && URL.canParse(url);
  if (isRootRelative || isAbsoluteWebUrl) return url;
  throw invalidInput(`${field} must be an http(s) or root-relative URL`);
}
