export type TixFixJsonValue =
  string | number | boolean | null | TixFixJsonValue[] | TixFixJsonObject;

export interface TixFixJsonObject {
  [key: string]: TixFixJsonValue;
}

export const TIXFIX_TICKET_STATUSES = [
  "open",
  "in_progress",
  "resolved",
  "closed",
  "reopened",
] as const;
export type TixFixTicketStatus = (typeof TIXFIX_TICKET_STATUSES)[number];

export const TIXFIX_TICKET_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;
export type TixFixTicketPriority = (typeof TIXFIX_TICKET_PRIORITIES)[number];

export const TIXFIX_TICKET_SEVERITIES = ["minor", "major", "critical"] as const;
export type TixFixTicketSeverity = (typeof TIXFIX_TICKET_SEVERITIES)[number];

export const TIXFIX_ROLES = ["user", "support", "developer"] as const;
export type TixFixRole = (typeof TIXFIX_ROLES)[number];

export const TIXFIX_COMMENT_VISIBILITIES = ["public", "internal"] as const;
export type TixFixCommentVisibility =
  (typeof TIXFIX_COMMENT_VISIBILITIES)[number];

export const TIXFIX_LOG_EVENT_KINDS = [
  "custom",
  "error",
  "network",
  "navigation",
  "interaction",
  "console",
  "environment",
  "server_error",
] as const;
export type TixFixLogEventKind = (typeof TIXFIX_LOG_EVENT_KINDS)[number];

export type TixFixTicketOrigin =
  "user_submitted" | "client_error" | "server_error";

/** An event as captured, before the server attaches a trusted identity. */
export interface TixFixLogEventInput {
  eventId: string;
  sessionId: string | null;
  kind: TixFixLogEventKind;
  name: string;
  data: TixFixJsonObject;
  /** ISO 8601 UTC timestamp. */
  occurredAt: string;
}

/** One stored entry in a user's activity log. */
export interface TixFixLogEvent extends TixFixLogEventInput {
  /** The host app's user ID, or `null` when the visitor was logged out. */
  userId: string | null;
  anonymousId: string | null;
}

export interface TixFixTicket {
  ticketId: string;
  title: string;
  description: string;
  status: TixFixTicketStatus;
  priority: TixFixTicketPriority;
  severity: TixFixTicketSeverity;
  origin: TixFixTicketOrigin;
  reporterUserId: string | null;
  reporterAnonymousId: string | null;
  assigneeId: string | null;
  category: string | null;
  tags: string[];
  /** Stable hash of the underlying error; `null` for user-submitted tickets. */
  fingerprint: string | null;
  /**
   * Equals `fingerprint` while the ticket is active and `null` once it is
   * resolved or closed. Storage enforces uniqueness on this field, which is
   * what stops concurrent identical errors from opening two tickets.
   */
  openFingerprint: string | null;
  occurrenceCount: number;
  affectedUserIds: string[];
  environment: TixFixJsonObject;
  externalIssueUrl: string | null;
  createdAt: string;
  updatedAt: string;
  lastOccurredAt: string;
}

/** The fields of a ticket its reporter may see. */
export type TixFixTicketUserView = Omit<
  TixFixTicket,
  "fingerprint" | "openFingerprint" | "affectedUserIds" | "externalIssueUrl"
>;

export interface TixFixTicketComment {
  commentId: string;
  ticketId: string;
  authorId: string | null;
  authorRole: TixFixRole;
  body: string;
  /** `internal` comments are never returned to callers with the `user` role. */
  visibility: TixFixCommentVisibility;
  createdAt: string;
}

/** Attachment metadata. The host app stores the file itself. */
export interface TixFixTicketAttachment {
  attachmentId: string;
  ticketId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  url: string;
  uploadedById: string | null;
  createdAt: string;
}

export interface TixFixTicketHistoryEntry {
  historyId: string;
  ticketId: string;
  actorId: string | null;
  actorRole: TixFixRole;
  /** The ticket field that changed, or `created`, `comment`, `attachment`. */
  field: string;
  previousValue: TixFixJsonValue;
  nextValue: TixFixJsonValue;
  createdAt: string;
}

export interface TixFixIdentityLink {
  anonymousId: string;
  userId: string;
  linkedAt: string;
}

export interface TixFixErrorDetails {
  name: string;
  message: string;
  stack: string | null;
}

export interface TixFixSubmitTicketInput {
  title: string;
  description: string;
  priority?: TixFixTicketPriority;
  severity?: TixFixTicketSeverity;
  category?: string | null;
  tags?: string[];
  environment?: TixFixJsonObject;
}

/** Changes to a ticket. Callers with the `user` role may only set `status`. */
export interface TixFixTicketChanges {
  title?: string;
  status?: TixFixTicketStatus;
  priority?: TixFixTicketPriority;
  severity?: TixFixTicketSeverity;
  assigneeId?: string | null;
  category?: string | null;
  tags?: string[];
  externalIssueUrl?: string | null;
}

export interface TixFixAddCommentInput {
  body: string;
  visibility?: TixFixCommentVisibility;
}

export interface TixFixAddAttachmentInput {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  url: string;
}

export interface TixFixTicketListFilter {
  statuses?: TixFixTicketStatus[];
  reporterUserId?: string;
  assigneeId?: string;
  tag?: string;
  pageSize?: number;
  /** The `nextCursor` of the previous page. */
  cursor?: string;
}

export interface TixFixTicketPage {
  tickets: (TixFixTicket | TixFixTicketUserView)[];
  nextCursor: string | null;
}

export interface TixFixTicketDetails {
  ticket: TixFixTicket | TixFixTicketUserView;
  comments: TixFixTicketComment[];
  attachments: TixFixTicketAttachment[];
  /** Present only for `support` and `developer` callers. */
  history?: TixFixTicketHistoryEntry[];
  /** Present only for `support` and `developer` callers. */
  trail?: TixFixLogEvent[];
}

export interface TixFixErrorReportResult {
  /** `null` when the matching trigger is switched off. */
  ticketId: string | null;
  /** `true` when the error was added to an existing open ticket. */
  grouped: boolean;
}

/** Return the event to keep it, a modified copy to scrub it, or `null` to drop it. */
export type TixFixRedactHook = (
  event: TixFixLogEventInput,
) => TixFixLogEventInput | null;

export type TixFixInternalErrorListener = (error: unknown) => void;
