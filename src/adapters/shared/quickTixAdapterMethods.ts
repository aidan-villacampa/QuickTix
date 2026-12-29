import type { QuickTixTicketHistoryEntry } from "../../shared/quickTixTypes";
import type {
  QuickTixRecordOutcome,
  QuickTixStorageAdapter,
} from "../QuickTixStorageAdapter";
import {
  QUICKTIX_ATTACHMENT_DEFINITION,
  QUICKTIX_COMMENT_DEFINITION,
  QUICKTIX_HISTORY_DEFINITION,
  QUICKTIX_LOG_EVENT_DEFINITION,
  QUICKTIX_TRAIL_EVENT_DEFINITION,
  type QuickTixRecordDefinition,
} from "./quickTixRecordDefinitions";

export type QuickTixLogEventMethods = Pick<
  QuickTixStorageAdapter,
  | "quickTixInsertLogEvents"
  | "quickTixListLogEvents"
  | "quickTixDeleteLogEventsBefore"
  | "quickTixDeleteLogEventsForScope"
>;

export type QuickTixTicketReadMethods = Pick<
  QuickTixStorageAdapter,
  "quickTixGetTicket" | "quickTixListTickets"
>;

export type QuickTixTicketWriteMethods = Pick<
  QuickTixStorageAdapter,
  | "quickTixInsertTicket"
  | "quickTixUpdateTicket"
  | "quickTixRecordTicketOccurrence"
  | "quickTixDeleteTicket"
>;

export type QuickTixIdentityMethods = Pick<
  QuickTixStorageAdapter,
  | "quickTixInsertIdentityLink"
  | "quickTixGetIdentityLink"
  | "quickTixListLinkedAnonymousIds"
  | "quickTixDeleteIdentityLinksForUser"
>;

export type QuickTixTicketRecordMethods = Omit<
  QuickTixStorageAdapter,
  | keyof QuickTixLogEventMethods
  | keyof QuickTixTicketReadMethods
  | keyof QuickTixTicketWriteMethods
  | keyof QuickTixIdentityMethods
>;

/** What a database must offer for the records attached to a ticket. */
export interface QuickTixTicketRecordAccess {
  insert: <StoredRecord>(
    definition: QuickTixRecordDefinition<StoredRecord>,
    records: StoredRecord[],
  ) => Promise<void>;
  /** Stores a record and its history entry together, or neither. */
  insertWithHistory: <StoredRecord extends { ticketId: string }>(
    definition: QuickTixRecordDefinition<StoredRecord>,
    record: StoredRecord,
    historyEntry: QuickTixTicketHistoryEntry,
  ) => Promise<QuickTixRecordOutcome>;
  /** Lists one ticket's records, ascending by each of `orderFields` in turn. */
  listForTicket: <StoredRecord>(
    definition: QuickTixRecordDefinition<StoredRecord>,
    ticketId: string,
    orderFields: (keyof StoredRecord & string)[],
  ) => Promise<StoredRecord[]>;
}

/** Reads trail rows without the ticket ID the caller already has. */
const TRAIL_AS_LOG_EVENTS = {
  ...QUICKTIX_LOG_EVENT_DEFINITION,
  table: QUICKTIX_TRAIL_EVENT_DEFINITION.table,
};

export function quickTixCreateTicketRecordMethods({
  insert,
  insertWithHistory,
  listForTicket,
}: QuickTixTicketRecordAccess): QuickTixTicketRecordMethods {
  return {
    quickTixInsertTicketTrailEvents: (ticketId, events) => {
      const trailEvents = events.map((event) => ({ ...event, ticketId }));
      return insert(QUICKTIX_TRAIL_EVENT_DEFINITION, trailEvents);
    },
    quickTixListTicketTrailEvents: (id) =>
      listForTicket(TRAIL_AS_LOG_EVENTS, id, ["occurredAt", "eventId"]),
    quickTixInsertTicketComment: (comment, historyEntry) =>
      insertWithHistory(QUICKTIX_COMMENT_DEFINITION, comment, historyEntry),
    quickTixListTicketComments: (id) =>
      listForTicket(QUICKTIX_COMMENT_DEFINITION, id, [
        "createdAt",
        "commentId",
      ]),
    quickTixInsertTicketAttachment: (attachment, historyEntry) =>
      insertWithHistory(
        QUICKTIX_ATTACHMENT_DEFINITION,
        attachment,
        historyEntry,
      ),
    quickTixListTicketAttachments: (id) =>
      listForTicket(QUICKTIX_ATTACHMENT_DEFINITION, id, [
        "createdAt",
        "attachmentId",
      ]),
    quickTixInsertTicketHistoryEntries: (entries) =>
      insert(QUICKTIX_HISTORY_DEFINITION, entries),
    quickTixListTicketHistoryEntries: (id) =>
      listForTicket(QUICKTIX_HISTORY_DEFINITION, id, [
        "createdAt",
        "historyId",
      ]),
  };
}
