import {
  QUICKTIX_TABLE_IDENTITY_LINKS,
  QUICKTIX_TABLE_LOG_EVENTS,
  QUICKTIX_TABLE_TICKET_ATTACHMENTS,
  QUICKTIX_TABLE_TICKET_COMMENTS,
  QUICKTIX_TABLE_TICKET_HISTORY,
  QUICKTIX_TABLE_TICKET_TRAIL_EVENTS,
  QUICKTIX_TABLE_TICKETS,
} from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type {
  QuickTixIdentityLink,
  QuickTixLogEvent,
  QuickTixTicket,
  QuickTixTicketAttachment,
  QuickTixTicketComment,
  QuickTixTicketHistoryEntry,
} from "../../shared/quickTixTypes";

export type QuickTixFieldKind = "text" | "integer" | "timestamp" | "json";

/** Describes how one record type is stored. Every database adapter uses these. */
export interface QuickTixRecordDefinition<StoredRecord> {
  table: string;
  /** Names of the fields that identify a record. */
  keys: string[];
  fields: Record<keyof StoredRecord & string, QuickTixFieldKind>;
}

export type QuickTixTrailEvent = QuickTixLogEvent & { ticketId: string };

export const QUICKTIX_LOG_EVENT_DEFINITION: QuickTixRecordDefinition<QuickTixLogEvent> =
  {
    table: QUICKTIX_TABLE_LOG_EVENTS,
    keys: ["eventId"],
    fields: {
      eventId: "text",
      userId: "text",
      anonymousId: "text",
      sessionId: "text",
      kind: "text",
      name: "text",
      data: "json",
      occurredAt: "timestamp",
    },
  };

export const QUICKTIX_TRAIL_EVENT_DEFINITION: QuickTixRecordDefinition<QuickTixTrailEvent> =
  {
    table: QUICKTIX_TABLE_TICKET_TRAIL_EVENTS,
    keys: ["ticketId", "eventId"],
    fields: { ticketId: "text", ...QUICKTIX_LOG_EVENT_DEFINITION.fields },
  };

export const QUICKTIX_TICKET_DEFINITION: QuickTixRecordDefinition<QuickTixTicket> =
  {
    table: QUICKTIX_TABLE_TICKETS,
    keys: ["ticketId"],
    fields: {
      ticketId: "text",
      title: "text",
      description: "text",
      status: "text",
      priority: "text",
      severity: "text",
      origin: "text",
      reporterUserId: "text",
      reporterAnonymousId: "text",
      assigneeId: "text",
      category: "text",
      tags: "json",
      fingerprint: "text",
      openFingerprint: "text",
      occurrenceCount: "integer",
      affectedUserIds: "json",
      environment: "json",
      externalIssueUrl: "text",
      createdAt: "timestamp",
      updatedAt: "timestamp",
      lastOccurredAt: "timestamp",
    },
  };

export const QUICKTIX_COMMENT_DEFINITION: QuickTixRecordDefinition<QuickTixTicketComment> =
  {
    table: QUICKTIX_TABLE_TICKET_COMMENTS,
    keys: ["commentId"],
    fields: {
      commentId: "text",
      ticketId: "text",
      authorId: "text",
      authorRole: "text",
      body: "text",
      visibility: "text",
      createdAt: "timestamp",
    },
  };

export const QUICKTIX_ATTACHMENT_DEFINITION: QuickTixRecordDefinition<QuickTixTicketAttachment> =
  {
    table: QUICKTIX_TABLE_TICKET_ATTACHMENTS,
    keys: ["attachmentId"],
    fields: {
      attachmentId: "text",
      ticketId: "text",
      fileName: "text",
      contentType: "text",
      sizeBytes: "integer",
      url: "text",
      uploadedById: "text",
      createdAt: "timestamp",
    },
  };

export const QUICKTIX_HISTORY_DEFINITION: QuickTixRecordDefinition<QuickTixTicketHistoryEntry> =
  {
    table: QUICKTIX_TABLE_TICKET_HISTORY,
    keys: ["historyId"],
    fields: {
      historyId: "text",
      ticketId: "text",
      actorId: "text",
      actorRole: "text",
      field: "text",
      previousValue: "json",
      nextValue: "json",
      createdAt: "timestamp",
    },
  };

export const QUICKTIX_IDENTITY_LINK_DEFINITION: QuickTixRecordDefinition<QuickTixIdentityLink> =
  {
    table: QUICKTIX_TABLE_IDENTITY_LINKS,
    keys: ["anonymousId"],
    fields: { anonymousId: "text", userId: "text", linkedAt: "timestamp" },
  };

export function quickTixListFields<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
): [keyof StoredRecord & string, QuickTixFieldKind][] {
  return Object.entries(definition.fields) as [
    keyof StoredRecord & string,
    QuickTixFieldKind,
  ][];
}

/** `reporterUserId` is stored in the column `reporter_user_id`. */
export function quickTixToColumnName(field: string): string {
  return field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/** Names the given fields after their columns and leaves out the others. */
export function quickTixToColumns<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  record: Partial<StoredRecord>,
): Record<string, unknown> {
  const entries = quickTixListFields(definition)
    .filter(([field]) => Object.hasOwn(record, field))
    .map(([field]) => [quickTixToColumnName(field), record[field]]);
  return Object.fromEntries(entries) as Record<string, unknown>;
}

/** Tests whether a record still holds each of the expected values. */
export function quickTixHoldsValues<StoredRecord extends object>(
  record: StoredRecord,
  expected: Partial<StoredRecord>,
): boolean {
  return Object.entries(expected).every(
    ([field, value]) =>
      JSON.stringify(record[field as keyof StoredRecord]) ===
      JSON.stringify(value),
  );
}

/** Converts what a driver returned into a record. */
export function quickTixReadRecord<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  readField: (field: keyof StoredRecord & string) => unknown,
  readJson: (value: unknown) => unknown = (value) => value,
): StoredRecord {
  const entries = quickTixListFields(definition).map(([field, kind]) => [
    field,
    readValue(readField(field), kind, readJson),
  ]);
  return Object.fromEntries(entries) as StoredRecord;
}

/** Copies a record, turning its ISO timestamps into `Date` objects. */
export function quickTixWithNativeDates<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  record: Partial<StoredRecord>,
): Record<string, unknown> {
  const entries = quickTixListFields(definition)
    .filter(([field]) => Object.hasOwn(record, field))
    .map(([field, kind]) => {
      const value: unknown = record[field];
      const isTimestamp = kind === "timestamp" && typeof value === "string";
      return [field, isTimestamp ? new Date(value) : value];
    });
  return Object.fromEntries(entries) as Record<string, unknown>;
}

export function quickTixToIsoTimestamp(value: unknown): string {
  const date =
    typeof value === "string" || value instanceof Date ? new Date(value) : null;
  if (date && !Number.isNaN(date.getTime())) return date.toISOString();
  throw new QuickTixError(
    "storage_failure",
    "Storage returned a bad timestamp",
  );
}

export function quickTixSplitIntoChunks<Item>(
  items: Item[],
  chunkSize: number,
): Item[][] {
  const chunkCount = Math.ceil(items.length / chunkSize);
  return Array.from({ length: chunkCount }, (_, index) =>
    items.slice(index * chunkSize, (index + 1) * chunkSize),
  );
}

/** Looks for a driver error code, including on errors wrapped by an ORM. */
export function quickTixHasErrorCode(
  error: unknown,
  codes: readonly (string | number)[],
): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, cause } = error as { code?: unknown; cause?: unknown };
  return (
    codes.some((expected) => expected === code) ||
    quickTixHasErrorCode(cause, codes)
  );
}

function readValue(
  value: unknown,
  kind: QuickTixFieldKind,
  readJson: (value: unknown) => unknown,
): unknown {
  if (value === null || value === undefined) return null;
  if (kind === "timestamp") return quickTixToIsoTimestamp(value);
  // Drivers return 64-bit integers as strings or bigints.
  if (kind === "integer") return Number(value);
  if (kind === "json") return readJson(value);
  return value;
}
