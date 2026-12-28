import {
  TIXFIX_TABLE_IDENTITY_LINKS,
  TIXFIX_TABLE_LOG_EVENTS,
  TIXFIX_TABLE_TICKET_ATTACHMENTS,
  TIXFIX_TABLE_TICKET_COMMENTS,
  TIXFIX_TABLE_TICKET_HISTORY,
  TIXFIX_TABLE_TICKET_TRAIL_EVENTS,
  TIXFIX_TABLE_TICKETS,
} from "../../shared/tixFixConstants";
import { TixFixError } from "../../shared/TixFixError";
import type {
  TixFixIdentityLink,
  TixFixLogEvent,
  TixFixTicket,
  TixFixTicketAttachment,
  TixFixTicketComment,
  TixFixTicketHistoryEntry,
} from "../../shared/tixFixTypes";

export type TixFixFieldKind = "text" | "integer" | "timestamp" | "json";

/** Describes how one record type is stored. Every database adapter uses these. */
export interface TixFixRecordDefinition<StoredRecord> {
  table: string;
  /** Names of the fields that identify a record. */
  keys: string[];
  fields: Record<keyof StoredRecord & string, TixFixFieldKind>;
}

export type TixFixTrailEvent = TixFixLogEvent & { ticketId: string };

export const TIXFIX_LOG_EVENT_DEFINITION: TixFixRecordDefinition<TixFixLogEvent> =
  {
    table: TIXFIX_TABLE_LOG_EVENTS,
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

export const TIXFIX_TRAIL_EVENT_DEFINITION: TixFixRecordDefinition<TixFixTrailEvent> =
  {
    table: TIXFIX_TABLE_TICKET_TRAIL_EVENTS,
    keys: ["ticketId", "eventId"],
    fields: { ticketId: "text", ...TIXFIX_LOG_EVENT_DEFINITION.fields },
  };

export const TIXFIX_TICKET_DEFINITION: TixFixRecordDefinition<TixFixTicket> = {
  table: TIXFIX_TABLE_TICKETS,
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

export const TIXFIX_COMMENT_DEFINITION: TixFixRecordDefinition<TixFixTicketComment> =
  {
    table: TIXFIX_TABLE_TICKET_COMMENTS,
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

export const TIXFIX_ATTACHMENT_DEFINITION: TixFixRecordDefinition<TixFixTicketAttachment> =
  {
    table: TIXFIX_TABLE_TICKET_ATTACHMENTS,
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

export const TIXFIX_HISTORY_DEFINITION: TixFixRecordDefinition<TixFixTicketHistoryEntry> =
  {
    table: TIXFIX_TABLE_TICKET_HISTORY,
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

export const TIXFIX_IDENTITY_LINK_DEFINITION: TixFixRecordDefinition<TixFixIdentityLink> =
  {
    table: TIXFIX_TABLE_IDENTITY_LINKS,
    keys: ["anonymousId"],
    fields: { anonymousId: "text", userId: "text", linkedAt: "timestamp" },
  };

export function tixFixListFields<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
): [keyof StoredRecord & string, TixFixFieldKind][] {
  return Object.entries(definition.fields) as [
    keyof StoredRecord & string,
    TixFixFieldKind,
  ][];
}

/** `reporterUserId` is stored in the column `reporter_user_id`. */
export function tixFixToColumnName(field: string): string {
  return field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/** Converts what a driver returned into a record. */
export function tixFixReadRecord<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  readField: (field: keyof StoredRecord & string) => unknown,
  readJson: (value: unknown) => unknown = (value) => value,
): StoredRecord {
  const entries = tixFixListFields(definition).map(([field, kind]) => [
    field,
    readValue(readField(field), kind, readJson),
  ]);
  return Object.fromEntries(entries) as StoredRecord;
}

/** Copies a record, turning its ISO timestamps into `Date` objects. */
export function tixFixWithNativeDates<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  record: Partial<StoredRecord>,
): Record<string, unknown> {
  const entries = tixFixListFields(definition)
    .filter(([field]) => Object.hasOwn(record, field))
    .map(([field, kind]) => {
      const value: unknown = record[field];
      const isTimestamp = kind === "timestamp" && typeof value === "string";
      return [field, isTimestamp ? new Date(value) : value];
    });
  return Object.fromEntries(entries) as Record<string, unknown>;
}

export function tixFixToIsoTimestamp(value: unknown): string {
  const date =
    typeof value === "string" || value instanceof Date ? new Date(value) : null;
  if (date && !Number.isNaN(date.getTime())) return date.toISOString();
  throw new TixFixError("storage_failure", "Storage returned a bad timestamp");
}

export function tixFixSplitIntoChunks<Item>(
  items: Item[],
  chunkSize: number,
): Item[][] {
  const chunkCount = Math.ceil(items.length / chunkSize);
  return Array.from({ length: chunkCount }, (_, index) =>
    items.slice(index * chunkSize, (index + 1) * chunkSize),
  );
}

/** Looks for a driver error code, including on errors wrapped by an ORM. */
export function tixFixHasErrorCode(
  error: unknown,
  codes: readonly (string | number)[],
): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, cause } = error as { code?: unknown; cause?: unknown };
  return (
    codes.some((expected) => expected === code) ||
    tixFixHasErrorCode(cause, codes)
  );
}

function readValue(
  value: unknown,
  kind: TixFixFieldKind,
  readJson: (value: unknown) => unknown,
): unknown {
  if (value === null || value === undefined) return null;
  if (kind === "timestamp") return tixFixToIsoTimestamp(value);
  // Drivers return 64-bit integers as strings or bigints.
  if (kind === "integer") return Number(value);
  if (kind === "json") return readJson(value);
  return value;
}
