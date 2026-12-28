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
  QUICKTIX_TABLE_IDENTITY_LINKS,
  QUICKTIX_TABLE_LOG_EVENTS,
  QUICKTIX_TABLE_TICKET_ATTACHMENTS,
  QUICKTIX_TABLE_TICKET_COMMENTS,
  QUICKTIX_TABLE_TICKET_HISTORY,
  QUICKTIX_TABLE_TICKET_TRAIL_EVENTS,
  QUICKTIX_TABLE_TICKETS,
} from "../../shared/quickTixConstants";
import type {
  QuickTixJsonObject,
  QuickTixJsonValue,
} from "../../shared/quickTixTypes";

export const quickTixLogEventsTable = pgTable(
  QUICKTIX_TABLE_LOG_EVENTS,
  { eventId: text("event_id").primaryKey(), ...createEventColumns() },
  (table) => [
    index("quicktix_log_events_user_index").on(table.userId, table.occurredAt),
    index("quicktix_log_events_anonymous_index").on(
      table.anonymousId,
      table.occurredAt,
    ),
    index("quicktix_log_events_occurred_index").on(table.occurredAt),
  ],
);

export const quickTixTicketsTable = pgTable(
  QUICKTIX_TABLE_TICKETS,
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
    environment: jsonb("environment").$type<QuickTixJsonObject>().notNull(),
    externalIssueUrl: text("external_issue_url"),
    createdAt: createTimestamp("created_at"),
    updatedAt: createTimestamp("updated_at"),
    lastOccurredAt: createTimestamp("last_occurred_at"),
  },
  (table) => [
    index("quicktix_tickets_created_index").on(table.createdAt, table.ticketId),
    index("quicktix_tickets_reporter_user_index").on(table.reporterUserId),
    index("quicktix_tickets_reporter_anonymous_index").on(
      table.reporterAnonymousId,
    ),
    index("quicktix_tickets_assignee_index").on(table.assigneeId),
    index("quicktix_tickets_tags_index").using("gin", table.tags),
    index("quicktix_tickets_affected_users_index").using(
      "gin",
      table.affectedUserIds,
    ),
  ],
);

export const quickTixTicketTrailEventsTable = pgTable(
  QUICKTIX_TABLE_TICKET_TRAIL_EVENTS,
  {
    ticketId: createTicketReference(),
    eventId: text("event_id").notNull(),
    ...createEventColumns(),
  },
  (table) => [primaryKey({ columns: [table.ticketId, table.eventId] })],
);

export const quickTixTicketCommentsTable = pgTable(
  QUICKTIX_TABLE_TICKET_COMMENTS,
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
    index("quicktix_ticket_comments_ticket_index").on(
      table.ticketId,
      table.createdAt,
    ),
  ],
);

export const quickTixTicketAttachmentsTable = pgTable(
  QUICKTIX_TABLE_TICKET_ATTACHMENTS,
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
    index("quicktix_ticket_attachments_ticket_index").on(
      table.ticketId,
      table.createdAt,
    ),
  ],
);

export const quickTixTicketHistoryTable = pgTable(
  QUICKTIX_TABLE_TICKET_HISTORY,
  {
    historyId: text("history_id").primaryKey(),
    ticketId: createTicketReference(),
    actorId: text("actor_id"),
    actorRole: text("actor_role").notNull(),
    field: text("field").notNull(),
    previousValue: jsonb("previous_value").$type<QuickTixJsonValue>(),
    nextValue: jsonb("next_value").$type<QuickTixJsonValue>(),
    createdAt: createTimestamp("created_at"),
  },
  (table) => [
    index("quicktix_ticket_history_ticket_index").on(
      table.ticketId,
      table.createdAt,
    ),
  ],
);

export const quickTixIdentityLinksTable = pgTable(
  QUICKTIX_TABLE_IDENTITY_LINKS,
  {
    anonymousId: text("anonymous_id").primaryKey(),
    userId: text("user_id").notNull(),
    linkedAt: createTimestamp("linked_at"),
  },
  (table) => [index("quicktix_identity_links_user_index").on(table.userId)],
);

function createTimestamp(name: string) {
  return timestamp(name, { withTimezone: true }).notNull();
}

function createTicketReference() {
  return text("ticket_id")
    .notNull()
    .references(() => quickTixTicketsTable.ticketId, { onDelete: "cascade" });
}

function createEventColumns() {
  return {
    userId: text("user_id"),
    anonymousId: text("anonymous_id"),
    sessionId: text("session_id"),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    data: jsonb("data").$type<QuickTixJsonObject>().notNull(),
    occurredAt: createTimestamp("occurred_at"),
  };
}
