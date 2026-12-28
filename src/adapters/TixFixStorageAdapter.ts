import type {
  TixFixIdentityLink,
  TixFixLogEvent,
  TixFixTicket,
  TixFixTicketAttachment,
  TixFixTicketComment,
  TixFixTicketHistoryEntry,
  TixFixTicketStatus,
} from "../shared/tixFixTypes";

/**
 * Everything that belongs to one person. A record matches when its user ID
 * equals `userId`, or when it has no user ID and its anonymous ID is listed.
 */
export interface TixFixIdentityScope {
  userId: string | null;
  anonymousIds: string[];
}

export interface TixFixLogEventQuery {
  scope: TixFixIdentityScope;
  /** Inclusive ISO 8601 lower bound, or `null` for no bound. */
  occurredSince: string | null;
  /** Maximum number of events, or `null` for all of them. */
  limit: number | null;
}

export interface TixFixTicketPosition {
  createdAt: string;
  ticketId: string;
}

/** All present filters must match. Results are newest first. */
export interface TixFixTicketQuery {
  reporterScope?: TixFixIdentityScope;
  statuses?: TixFixTicketStatus[];
  assigneeId?: string;
  tag?: string;
  affectedUserId?: string;
  /** Return only tickets sorted after this position. */
  after?: TixFixTicketPosition;
  limit: number;
}

export type TixFixTicketStoredChanges = Partial<
  Omit<TixFixTicket, "ticketId" | "createdAt">
>;

export interface TixFixTicketOccurrence {
  openFingerprint: string;
  affectedUserId: string | null;
  occurredAt: string;
}

/** `conflict` means another ticket already holds the same `openFingerprint`. */
export type TixFixInsertOutcome = "written" | "conflict";
export type TixFixUpdateOutcome = TixFixInsertOutcome | "missing";

/**
 * The contract between TixFix and the host app's database. Implement it to
 * store TixFix data anywhere. All timestamps are ISO 8601 UTC strings with
 * millisecond precision, both going in and coming out.
 */
export interface TixFixStorageAdapter {
  /** Must ignore events whose `eventId` is already stored: clients retry. */
  tixFixInsertLogEvents(events: TixFixLogEvent[]): Promise<void>;
  /** Newest first, ties broken by `eventId` descending. */
  tixFixListLogEvents(query: TixFixLogEventQuery): Promise<TixFixLogEvent[]>;
  /** Deletes events strictly older than `cutoff` and returns how many. */
  tixFixDeleteLogEventsBefore(cutoff: string): Promise<number>;
  tixFixDeleteLogEventsForScope(scope: TixFixIdentityScope): Promise<number>;

  tixFixInsertTicket(ticket: TixFixTicket): Promise<TixFixInsertOutcome>;
  tixFixGetTicket(ticketId: string): Promise<TixFixTicket | null>;
  tixFixUpdateTicket(
    ticketId: string,
    changes: TixFixTicketStoredChanges,
  ): Promise<TixFixUpdateOutcome>;
  /**
   * Atomically adds one occurrence to the ticket holding `openFingerprint`,
   * sets `lastOccurredAt` and `updatedAt`, and adds the affected user once.
   * Returns the updated ticket, or `null` when no ticket matches.
   */
  tixFixRecordTicketOccurrence(
    occurrence: TixFixTicketOccurrence,
  ): Promise<TixFixTicket | null>;
  /** Ordered by `createdAt`, then `ticketId`, both descending. */
  tixFixListTickets(query: TixFixTicketQuery): Promise<TixFixTicket[]>;
  /** Also deletes the ticket's trail, comments, attachments and history. */
  tixFixDeleteTicket(ticketId: string): Promise<void>;

  tixFixInsertTicketTrailEvents(
    ticketId: string,
    events: TixFixLogEvent[],
  ): Promise<void>;
  /** This and the lists below are oldest first. */
  tixFixListTicketTrailEvents(ticketId: string): Promise<TixFixLogEvent[]>;

  tixFixInsertTicketComment(comment: TixFixTicketComment): Promise<void>;
  tixFixListTicketComments(ticketId: string): Promise<TixFixTicketComment[]>;

  tixFixInsertTicketAttachment(
    attachment: TixFixTicketAttachment,
  ): Promise<void>;
  tixFixListTicketAttachments(
    ticketId: string,
  ): Promise<TixFixTicketAttachment[]>;

  tixFixInsertTicketHistoryEntries(
    entries: TixFixTicketHistoryEntry[],
  ): Promise<void>;
  tixFixListTicketHistoryEntries(
    ticketId: string,
  ): Promise<TixFixTicketHistoryEntry[]>;

  /**
   * Stores the link unless the anonymous ID is already linked, and returns
   * whichever link is stored. The first link always wins.
   */
  tixFixInsertIdentityLink(
    link: TixFixIdentityLink,
  ): Promise<TixFixIdentityLink>;
  tixFixListLinkedAnonymousIds(userId: string): Promise<string[]>;
  tixFixDeleteIdentityLinksForUser(userId: string): Promise<void>;
}
