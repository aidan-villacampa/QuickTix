import type { TixFixStorageAdapter } from "../TixFixStorageAdapter";
import {
  TIXFIX_ATTACHMENT_DEFINITION,
  TIXFIX_COMMENT_DEFINITION,
  TIXFIX_HISTORY_DEFINITION,
  TIXFIX_LOG_EVENT_DEFINITION,
  TIXFIX_TRAIL_EVENT_DEFINITION,
  type TixFixRecordDefinition,
} from "./tixFixRecordDefinitions";

export type TixFixLogEventMethods = Pick<
  TixFixStorageAdapter,
  | "tixFixInsertLogEvents"
  | "tixFixListLogEvents"
  | "tixFixDeleteLogEventsBefore"
  | "tixFixDeleteLogEventsForScope"
>;

export type TixFixTicketReadMethods = Pick<
  TixFixStorageAdapter,
  "tixFixGetTicket" | "tixFixListTickets"
>;

export type TixFixTicketWriteMethods = Pick<
  TixFixStorageAdapter,
  | "tixFixInsertTicket"
  | "tixFixUpdateTicket"
  | "tixFixRecordTicketOccurrence"
  | "tixFixDeleteTicket"
>;

export type TixFixIdentityMethods = Pick<
  TixFixStorageAdapter,
  | "tixFixInsertIdentityLink"
  | "tixFixListLinkedAnonymousIds"
  | "tixFixDeleteIdentityLinksForUser"
>;

export type TixFixTicketRecordMethods = Omit<
  TixFixStorageAdapter,
  | keyof TixFixLogEventMethods
  | keyof TixFixTicketReadMethods
  | keyof TixFixTicketWriteMethods
  | keyof TixFixIdentityMethods
>;

/** What a database must offer for the records attached to a ticket. */
export interface TixFixTicketRecordAccess {
  insert: <StoredRecord>(
    definition: TixFixRecordDefinition<StoredRecord>,
    records: StoredRecord[],
  ) => Promise<void>;
  /** Lists one ticket's records, ascending by each of `orderFields` in turn. */
  listForTicket: <StoredRecord>(
    definition: TixFixRecordDefinition<StoredRecord>,
    ticketId: string,
    orderFields: (keyof StoredRecord & string)[],
  ) => Promise<StoredRecord[]>;
}

/** Reads trail rows without the ticket ID the caller already has. */
const TRAIL_AS_LOG_EVENTS = {
  ...TIXFIX_LOG_EVENT_DEFINITION,
  table: TIXFIX_TRAIL_EVENT_DEFINITION.table,
};

export function tixFixCreateTicketRecordMethods({
  insert,
  listForTicket,
}: TixFixTicketRecordAccess): TixFixTicketRecordMethods {
  return {
    tixFixInsertTicketTrailEvents: (ticketId, events) => {
      const trailEvents = events.map((event) => ({ ...event, ticketId }));
      return insert(TIXFIX_TRAIL_EVENT_DEFINITION, trailEvents);
    },
    tixFixListTicketTrailEvents: (id) =>
      listForTicket(TRAIL_AS_LOG_EVENTS, id, ["occurredAt", "eventId"]),
    tixFixInsertTicketComment: (comment) =>
      insert(TIXFIX_COMMENT_DEFINITION, [comment]),
    tixFixListTicketComments: (id) =>
      listForTicket(TIXFIX_COMMENT_DEFINITION, id, ["createdAt", "commentId"]),
    tixFixInsertTicketAttachment: (attachment) =>
      insert(TIXFIX_ATTACHMENT_DEFINITION, [attachment]),
    tixFixListTicketAttachments: (id) =>
      listForTicket(TIXFIX_ATTACHMENT_DEFINITION, id, [
        "createdAt",
        "attachmentId",
      ]),
    tixFixInsertTicketHistoryEntries: (entries) =>
      insert(TIXFIX_HISTORY_DEFINITION, entries),
    tixFixListTicketHistoryEntries: (id) =>
      listForTicket(TIXFIX_HISTORY_DEFINITION, id, ["createdAt", "historyId"]),
  };
}
