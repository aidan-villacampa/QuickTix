import type {
  QuickTixIdentityLink,
  QuickTixLogEvent,
  QuickTixTicket,
  QuickTixTicketAttachment,
  QuickTixTicketComment,
  QuickTixTicketHistoryEntry,
  QuickTixTicketStatus,
} from "../shared/quickTixTypes";

/**
 * Everything that belongs to one person. A record matches when its user ID
 * equals `userId`, or when it has no user ID and its anonymous ID is listed.
 */
export interface QuickTixIdentityScope {
  userId: string | null;
  anonymousIds: string[];
}

export interface QuickTixLogEventQuery {
  scope: QuickTixIdentityScope;
  /** Inclusive ISO 8601 lower bound, or `null` for no bound. */
  occurredSince: string | null;
  /** Maximum number of events, or `null` for all of them. */
  limit: number | null;
}

export interface QuickTixTicketPosition {
  createdAt: string;
  ticketId: string;
}

/** All present filters must match. Results are newest first. */
export interface QuickTixTicketQuery {
  reporterScope?: QuickTixIdentityScope;
  statuses?: QuickTixTicketStatus[];
  assigneeId?: string;
  tag?: string;
  affectedUserId?: string;
  /** Return only tickets sorted after this position. */
  after?: QuickTixTicketPosition;
  limit: number;
}

export type QuickTixTicketStoredChanges = Partial<
  Omit<QuickTixTicket, "ticketId" | "createdAt">
>;

export interface QuickTixTicketOccurrence {
  openFingerprint: string;
  affectedUserId: string | null;
  occurredAt: string;
}

/** `conflict` means another ticket already holds the same `openFingerprint`. */
export type QuickTixInsertOutcome = "written" | "conflict";
export type QuickTixUpdateOutcome = QuickTixInsertOutcome | "missing";

/**
 * The contract between QuickTix and the host app's database. Implement it to
 * store QuickTix data anywhere. All timestamps are ISO 8601 UTC strings with
 * millisecond precision, both going in and coming out.
 */
export interface QuickTixStorageAdapter {
  /** Must ignore events whose `eventId` is already stored: clients retry. */
  quickTixInsertLogEvents(events: QuickTixLogEvent[]): Promise<void>;
  /** Newest first, ties broken by `eventId` descending. */
  quickTixListLogEvents(
    query: QuickTixLogEventQuery,
  ): Promise<QuickTixLogEvent[]>;
  /** Deletes events strictly older than `cutoff` and returns how many. */
  quickTixDeleteLogEventsBefore(cutoff: string): Promise<number>;
  quickTixDeleteLogEventsForScope(
    scope: QuickTixIdentityScope,
  ): Promise<number>;

  quickTixInsertTicket(ticket: QuickTixTicket): Promise<QuickTixInsertOutcome>;
  quickTixGetTicket(ticketId: string): Promise<QuickTixTicket | null>;
  quickTixUpdateTicket(
    ticketId: string,
    changes: QuickTixTicketStoredChanges,
  ): Promise<QuickTixUpdateOutcome>;
  /**
   * Atomically adds one occurrence to the ticket holding `openFingerprint`,
   * sets `lastOccurredAt` and `updatedAt`, and adds the affected user once.
   * Returns the updated ticket, or `null` when no ticket matches.
   */
  quickTixRecordTicketOccurrence(
    occurrence: QuickTixTicketOccurrence,
  ): Promise<QuickTixTicket | null>;
  /** Ordered by `createdAt`, then `ticketId`, both descending. */
  quickTixListTickets(query: QuickTixTicketQuery): Promise<QuickTixTicket[]>;
  /** Also deletes the ticket's trail, comments, attachments and history. */
  quickTixDeleteTicket(ticketId: string): Promise<void>;

  quickTixInsertTicketTrailEvents(
    ticketId: string,
    events: QuickTixLogEvent[],
  ): Promise<void>;
  /** This and the lists below are oldest first. */
  quickTixListTicketTrailEvents(ticketId: string): Promise<QuickTixLogEvent[]>;

  quickTixInsertTicketComment(comment: QuickTixTicketComment): Promise<void>;
  quickTixListTicketComments(
    ticketId: string,
  ): Promise<QuickTixTicketComment[]>;

  quickTixInsertTicketAttachment(
    attachment: QuickTixTicketAttachment,
  ): Promise<void>;
  quickTixListTicketAttachments(
    ticketId: string,
  ): Promise<QuickTixTicketAttachment[]>;

  quickTixInsertTicketHistoryEntries(
    entries: QuickTixTicketHistoryEntry[],
  ): Promise<void>;
  quickTixListTicketHistoryEntries(
    ticketId: string,
  ): Promise<QuickTixTicketHistoryEntry[]>;

  /**
   * Stores the link unless the anonymous ID is already linked, and returns
   * whichever link is stored. The first link always wins.
   */
  quickTixInsertIdentityLink(
    link: QuickTixIdentityLink,
  ): Promise<QuickTixIdentityLink>;
  quickTixListLinkedAnonymousIds(userId: string): Promise<string[]>;
  quickTixDeleteIdentityLinksForUser(userId: string): Promise<void>;
}
