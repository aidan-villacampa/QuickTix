import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import {
  TIXFIX_TABLE_IDENTITY_LINKS,
  TIXFIX_TABLE_LOG_EVENTS,
  TIXFIX_TABLE_TICKET_ATTACHMENTS,
  TIXFIX_TABLE_TICKET_COMMENTS,
  TIXFIX_TABLE_TICKET_HISTORY,
  TIXFIX_TABLE_TICKET_TRAIL_EVENTS,
  TIXFIX_TABLE_TICKETS,
} from "../../shared/tixFixConstants";
import type {
  TixFixJsonObject,
  TixFixJsonValue,
} from "../../shared/tixFixTypes";

export const tixFixLogEventsTable = pgTable(
  TIXFIX_TABLE_LOG_EVENTS,
  { eventId: text("event_id").primaryKey(), ...createEventColumns() },
  (table) => [
    index("tixfix_log_events_user_index").on(table.userId, table.occurredAt),
    index("tixfix_log_events_anonymous_index").on(
      table.anonymousId,
      table.occurredAt,
    ),
    index("tixfix_log_events_occurred_index").on(table.occurredAt),
  ],
);

export const tixFixTicketsTable = pgTable(
  TIXFIX_TABLE_TICKETS,
  {
    ticketId: text("ticket_id").primaryKey(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    status: text("status").notNull(),
    priority: text("priority").notNull(),
    severity: text("severity").notNull(),
    origin: text("origin").notNull(),
    reporterUserId: text("reporter_user_id"),
    reporterAnonymousId: text("reporter_anonymous_id"),
    assigneeId: text("assignee_id"),
    category: text("category"),
    tags: jsonb("tags").$type<string[]>().notNull(),
    fingerprint: text("fingerprint"),
    openFingerprint: text("open_fingerprint").unique(),
    occurrenceCount: integer("occurrence_count").notNull(),
    affectedUserIds: jsonb("affected_user_ids").$type<string[]>().notNull(),
    environment: jsonb("environment").$type<TixFixJsonObject>().notNull(),
    externalIssueUrl: text("external_issue_url"),
    createdAt: createTimestamp("created_at"),
    updatedAt: createTimestamp("updated_at"),
    lastOccurredAt: createTimestamp("last_occurred_at"),
  },
  (table) => [
    index("tixfix_tickets_created_index").on(table.createdAt, table.ticketId),
    index("tixfix_tickets_reporter_user_index").on(table.reporterUserId),
    index("tixfix_tickets_reporter_anonymous_index").on(
      table.reporterAnonymousId,
    ),
    index("tixfix_tickets_assignee_index").on(table.assigneeId),
    index("tixfix_tickets_tags_index").using("gin", table.tags),
    index("tixfix_tickets_affected_users_index").using(
      "gin",
      table.affectedUserIds,
    ),
  ],
);

export const tixFixTicketTrailEventsTable = pgTable(
  TIXFIX_TABLE_TICKET_TRAIL_EVENTS,
  {
    ticketId: createTicketReference(),
    eventId: text("event_id").notNull(),
    ...createEventColumns(),
  },
  (table) => [primaryKey({ columns: [table.ticketId, table.eventId] })],
);

export const tixFixTicketCommentsTable = pgTable(
  TIXFIX_TABLE_TICKET_COMMENTS,
  {
    commentId: text("comment_id").primaryKey(),
    ticketId: createTicketReference(),
    authorId: text("author_id"),
    authorRole: text("author_role").notNull(),
    body: text("body").notNull(),
    visibility: text("visibility").notNull(),
    createdAt: createTimestamp("created_at"),
  },
  (table) => [
    index("tixfix_ticket_comments_ticket_index").on(
      table.ticketId,
      table.createdAt,
    ),
  ],
);

export const tixFixTicketAttachmentsTable = pgTable(
  TIXFIX_TABLE_TICKET_ATTACHMENTS,
  {
    attachmentId: text("attachment_id").primaryKey(),
    ticketId: createTicketReference(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    url: text("url").notNull(),
    uploadedById: text("uploaded_by_id"),
    createdAt: createTimestamp("created_at"),
  },
  (table) => [
    index("tixfix_ticket_attachments_ticket_index").on(
      table.ticketId,
      table.createdAt,
    ),
  ],
);

export const tixFixTicketHistoryTable = pgTable(
  TIXFIX_TABLE_TICKET_HISTORY,
  {
    historyId: text("history_id").primaryKey(),
    ticketId: createTicketReference(),
    actorId: text("actor_id"),
    actorRole: text("actor_role").notNull(),
    field: text("field").notNull(),
    previousValue: jsonb("previous_value").$type<TixFixJsonValue>(),
    nextValue: jsonb("next_value").$type<TixFixJsonValue>(),
    createdAt: createTimestamp("created_at"),
  },
  (table) => [
    index("tixfix_ticket_history_ticket_index").on(
      table.ticketId,
      table.createdAt,
    ),
  ],
);

export const tixFixIdentityLinksTable = pgTable(
  TIXFIX_TABLE_IDENTITY_LINKS,
  {
    anonymousId: text("anonymous_id").primaryKey(),
    userId: text("user_id").notNull(),
    linkedAt: createTimestamp("linked_at"),
  },
  (table) => [index("tixfix_identity_links_user_index").on(table.userId)],
);

function createTimestamp(name: string) {
  return timestamp(name, { withTimezone: true }).notNull();
}

function createTicketReference() {
  return text("ticket_id")
    .notNull()
    .references(() => tixFixTicketsTable.ticketId, { onDelete: "cascade" });
}

function createEventColumns() {
  return {
    userId: text("user_id"),
    anonymousId: text("anonymous_id"),
    sessionId: text("session_id"),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    data: jsonb("data").$type<TixFixJsonObject>().notNull(),
    occurredAt: createTimestamp("occurred_at"),
  };
}
