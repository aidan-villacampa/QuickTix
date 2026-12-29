export type QuickTixJsonValue =
  string | number | boolean | null | QuickTixJsonValue[] | QuickTixJsonObject;

export interface QuickTixJsonObject {
  [key: string]: QuickTixJsonValue;
}

export const QUICKTIX_TICKET_STATUSES = [
  "open",
  "in_progress",
  "resolved",
  "closed",
  "reopened",
] as const;
export type QuickTixTicketStatus = (typeof QUICKTIX_TICKET_STATUSES)[number];

export const QUICKTIX_TICKET_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;
export type QuickTixTicketPriority =
  (typeof QUICKTIX_TICKET_PRIORITIES)[number];

export const QUICKTIX_TICKET_SEVERITIES = [
  "minor",
  "major",
  "critical",
] as const;
export type QuickTixTicketSeverity =
  (typeof QUICKTIX_TICKET_SEVERITIES)[number];

export const QUICKTIX_ROLES = ["user", "support", "developer"] as const;
export type QuickTixRole = (typeof QUICKTIX_ROLES)[number];

export const QUICKTIX_COMMENT_VISIBILITIES = ["public", "internal"] as const;
export type QuickTixCommentVisibility =
  (typeof QUICKTIX_COMMENT_VISIBILITIES)[number];

export const QUICKTIX_LOG_EVENT_KINDS = [
  "custom",
  "error",
  "network",
  "navigation",
  "interaction",
  "console",
  "environment",
  "server_error",
] as const;
export type QuickTixLogEventKind = (typeof QUICKTIX_LOG_EVENT_KINDS)[number];

export type QuickTixTicketOrigin =
  "user_submitted" | "client_error" | "server_error";

/** An event as captured, before the server attaches a trusted identity. */
export interface QuickTixLogEventInput {
  eventId: string;
  sessionId: string | null;
  kind: QuickTixLogEventKind;
  name: string;
  data: QuickTixJsonObject;
  /** ISO 8601 UTC timestamp. */
  occurredAt: string;
}

/** One stored entry in a user's activity log. */
export interface QuickTixLogEvent extends QuickTixLogEventInput {
  /** The host app's user ID, or `null` when the visitor was logged out. */
  userId: string | null;
  anonymousId: string | null;
}

export interface QuickTixTicket {
  ticketId: string;
  title: string;
  description: string;
  status: QuickTixTicketStatus;
  priority: QuickTixTicketPriority;
  severity: QuickTixTicketSeverity;
  origin: QuickTixTicketOrigin;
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
  environment: QuickTixJsonObject;
  externalIssueUrl: string | null;
  createdAt: string;
  updatedAt: string;
  lastOccurredAt: string;
}

/** The fields of a ticket its reporter may see. */
export type QuickTixTicketUserView = Omit<
  QuickTixTicket,
  "fingerprint" | "openFingerprint" | "affectedUserIds" | "externalIssueUrl"
>;

export interface QuickTixTicketComment {
  commentId: string;
  ticketId: string;
  authorId: string | null;
  authorRole: QuickTixRole;
  body: string;
  /** `internal` comments are never returned to callers with the `user` role. */
  visibility: QuickTixCommentVisibility;
  createdAt: string;
}

/** Attachment metadata. The host app stores the file itself. */
export interface QuickTixTicketAttachment {
  attachmentId: string;
  ticketId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  url: string;
  uploadedById: string | null;
  createdAt: string;
}

export interface QuickTixTicketHistoryEntry {
  historyId: string;
  ticketId: string;
  actorId: string | null;
  actorRole: QuickTixRole;
  /** The ticket field that changed, or `created`, `comment`, `attachment`. */
  field: string;
  previousValue: QuickTixJsonValue;
  nextValue: QuickTixJsonValue;
  createdAt: string;
}

export interface QuickTixIdentityLink {
  anonymousId: string;
  userId: string;
  linkedAt: string;
}

export interface QuickTixErrorDetails {
  name: string;
  message: string;
  stack: string | null;
}

export interface QuickTixSubmitTicketInput {
  title: string;
  description: string;
  priority?: QuickTixTicketPriority;
  severity?: QuickTixTicketSeverity;
  category?: string | null;
  tags?: string[];
  environment?: QuickTixJsonObject;
}

/** Changes to a ticket. Callers with the `user` role may only set `status`. */
export interface QuickTixTicketChanges {
  title?: string;
  status?: QuickTixTicketStatus;
  priority?: QuickTixTicketPriority;
  severity?: QuickTixTicketSeverity;
  assigneeId?: string | null;
  category?: string | null;
  tags?: string[];
  externalIssueUrl?: string | null;
}

export interface QuickTixAddCommentInput {
  /** Choose the ID yourself to make a retry safe: it is stored only once. */
  commentId?: string;
  body: string;
  visibility?: QuickTixCommentVisibility;
}

export interface QuickTixAddAttachmentInput {
  /** Choose the ID yourself to make a retry safe: it is stored only once. */
  attachmentId?: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  url: string;
}

export interface QuickTixTicketListFilter {
  statuses?: QuickTixTicketStatus[];
  reporterUserId?: string;
  assigneeId?: string;
  tag?: string;
  pageSize?: number;
  /** The `nextCursor` of the previous page. */
  cursor?: string;
}

export interface QuickTixTicketPage {
  tickets: (QuickTixTicket | QuickTixTicketUserView)[];
  nextCursor: string | null;
}

export interface QuickTixTicketDetails {
  ticket: QuickTixTicket | QuickTixTicketUserView;
  comments: QuickTixTicketComment[];
  attachments: QuickTixTicketAttachment[];
  /** Present only for `support` and `developer` callers. */
  history?: QuickTixTicketHistoryEntry[];
  /** Present only for `support` and `developer` callers. */
  trail?: QuickTixLogEvent[];
}

export interface QuickTixErrorReportResult {
  /** `null` when the matching trigger is switched off. */
  ticketId: string | null;
  /** `true` when the error was added to an existing open ticket. */
  grouped: boolean;
}

/** Return the event to keep it, a modified copy to scrub it, or `null` to drop it. */
export type QuickTixRedactHook = (
  event: QuickTixLogEventInput,
) => QuickTixLogEventInput | null;

/** Receives text after the built-in redaction and returns what to store. */
export type QuickTixTextRedactor = (text: string) => string;

export type QuickTixInternalErrorListener = (error: unknown) => void;
