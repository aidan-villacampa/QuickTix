import type {
  QuickTixIdentityLink,
  QuickTixLogEvent,
  QuickTixTicket,
  QuickTixTicketAttachment,
  QuickTixTicketComment,
  QuickTixTicketHistoryEntry,
} from "../../shared/quickTixTypes";
import type {
  QuickTixIdentityScope,
  QuickTixStorageAdapter,
  QuickTixTicketOccurrence,
  QuickTixTicketPosition,
  QuickTixTicketQuery,
} from "../QuickTixStorageAdapter";

interface MemoryState {
  logEvents: Map<string, QuickTixLogEvent>;
  tickets: Map<string, QuickTixTicket>;
  trailEvents: Map<string, QuickTixLogEvent[]>;
  comments: QuickTixTicketComment[];
  attachments: QuickTixTicketAttachment[];
  historyEntries: QuickTixTicketHistoryEntry[];
  identityLinks: Map<string, QuickTixIdentityLink>;
}

type LogEventMethods = Pick<
  QuickTixStorageAdapter,
  | "quickTixInsertLogEvents"
  | "quickTixListLogEvents"
  | "quickTixDeleteLogEventsBefore"
  | "quickTixDeleteLogEventsForScope"
>;
type TicketMethods = Pick<
  QuickTixStorageAdapter,
  | "quickTixInsertTicket"
  | "quickTixGetTicket"
  | "quickTixUpdateTicket"
  | "quickTixRecordTicketOccurrence"
  | "quickTixListTickets"
  | "quickTixDeleteTicket"
>;
type IdentityMethods = Pick<
  QuickTixStorageAdapter,
  | "quickTixInsertIdentityLink"
  | "quickTixListLinkedAnonymousIds"
  | "quickTixDeleteIdentityLinksForUser"
>;
type TicketRecordMethods = Omit<
  QuickTixStorageAdapter,
  keyof LogEventMethods | keyof TicketMethods | keyof IdentityMethods
>;

/** Keeps everything in process memory. For tests, demos and prototypes only. */
export function createQuickTixMemoryAdapter(): QuickTixStorageAdapter {
  const state: MemoryState = {
    logEvents: new Map(),
    tickets: new Map(),
    trailEvents: new Map(),
    comments: [],
    attachments: [],
    historyEntries: [],
    identityLinks: new Map(),
  };
  return {
    ...createLogEventMethods(state),
    ...createTicketMethods(state),
    ...createTicketRecordMethods(state),
    ...createIdentityMethods(state),
  };
}

function createLogEventMethods(state: MemoryState): LogEventMethods {
  const deleteWhere = (matches: (event: QuickTixLogEvent) => boolean) => {
    const doomed = [...state.logEvents.values()].filter(matches);
    for (const event of doomed) state.logEvents.delete(event.eventId);
    return Promise.resolve(doomed.length);
  };
  return {
    quickTixInsertLogEvents(events) {
      for (const event of events) {
        if (state.logEvents.has(event.eventId)) continue;
        state.logEvents.set(event.eventId, structuredClone(event));
      }
      return Promise.resolve();
    },
    quickTixListLogEvents({ scope, occurredSince, limit }) {
      const matching = [...state.logEvents.values()]
        .filter((event) => isInScope(scope, event.userId, event.anonymousId))
        .filter((event) => !occurredSince || event.occurredAt >= occurredSince)
        .sort((first, second) => compareEvents(second, first));
      return resolveCopy(matching.slice(0, limit ?? matching.length));
    },
    quickTixDeleteLogEventsBefore: (cutoff) =>
      deleteWhere((event) => event.occurredAt < cutoff),
    quickTixDeleteLogEventsForScope: (scope) =>
      deleteWhere((event) => isInScope(scope, event.userId, event.anonymousId)),
  };
}

function createTicketMethods(state: MemoryState): TicketMethods {
  const findOpen = (fingerprint: string | null | undefined) =>
    fingerprint
      ? [...state.tickets.values()].find(
          (ticket) => ticket.openFingerprint === fingerprint,
        )
      : undefined;
  return {
    quickTixInsertTicket(ticket) {
      if (findOpen(ticket.openFingerprint)) return Promise.resolve("conflict");
      state.tickets.set(ticket.ticketId, structuredClone(ticket));
      return Promise.resolve("written");
    },
    quickTixGetTicket: (ticketId) =>
      resolveCopy(state.tickets.get(ticketId) ?? null),
    quickTixUpdateTicket(ticketId, changes) {
      const ticket = state.tickets.get(ticketId);
      if (!ticket) return Promise.resolve("missing");
      const holder = findOpen(changes.openFingerprint);
      if (holder && holder.ticketId !== ticketId) {
        return Promise.resolve("conflict");
      }
      Object.assign(ticket, structuredClone(changes));
      return Promise.resolve("written");
    },
    quickTixRecordTicketOccurrence(occurrence) {
      const ticket = findOpen(occurrence.openFingerprint);
      if (ticket) applyOccurrence(ticket, occurrence);
      return resolveCopy(ticket ?? null);
    },
    quickTixListTickets(query) {
      const matching = [...state.tickets.values()]
        .filter((ticket) => matchesTicketQuery(ticket, query))
        .sort((first, second) => comparePositions(second, first));
      return resolveCopy(matching.slice(0, query.limit));
    },
    quickTixDeleteTicket: (ticketId) => deleteTicket(state, ticketId),
  };
}

function createTicketRecordMethods(state: MemoryState): TicketRecordMethods {
  return {
    quickTixInsertTicketTrailEvents(ticketId, events) {
      const existing = state.trailEvents.get(ticketId) ?? [];
      const combined = [...existing, ...structuredClone(events)];
      state.trailEvents.set(ticketId, combined.sort(compareEvents));
      return Promise.resolve();
    },
    quickTixListTicketTrailEvents: (ticketId) =>
      resolveCopy(state.trailEvents.get(ticketId) ?? []),
    quickTixInsertTicketComment(comment) {
      state.comments.push(structuredClone(comment));
      return Promise.resolve();
    },
    quickTixListTicketComments: (ticketId) =>
      listForTicket(state.comments, ticketId),
    quickTixInsertTicketAttachment(attachment) {
      state.attachments.push(structuredClone(attachment));
      return Promise.resolve();
    },
    quickTixListTicketAttachments: (ticketId) =>
      listForTicket(state.attachments, ticketId),
    quickTixInsertTicketHistoryEntries(entries) {
      state.historyEntries.push(...structuredClone(entries));
      return Promise.resolve();
    },
    quickTixListTicketHistoryEntries: (ticketId) =>
      listForTicket(state.historyEntries, ticketId),
  };
}

function createIdentityMethods(state: MemoryState): IdentityMethods {
  const listLinks = (userId: string) =>
    [...state.identityLinks.values()].filter((link) => link.userId === userId);
  return {
    quickTixInsertIdentityLink(link) {
      const stored = state.identityLinks.get(link.anonymousId) ?? { ...link };
      state.identityLinks.set(link.anonymousId, stored);
      return resolveCopy(stored);
    },
    quickTixListLinkedAnonymousIds: (userId) =>
      Promise.resolve(listLinks(userId).map((link) => link.anonymousId)),
    quickTixDeleteIdentityLinksForUser(userId) {
      for (const link of listLinks(userId)) {
        state.identityLinks.delete(link.anonymousId);
      }
      return Promise.resolve();
    },
  };
}

function deleteTicket(state: MemoryState, ticketId: string): Promise<void> {
  const isKept = (record: { ticketId: string }) => record.ticketId !== ticketId;
  state.tickets.delete(ticketId);
  state.trailEvents.delete(ticketId);
  state.comments = state.comments.filter(isKept);
  state.attachments = state.attachments.filter(isKept);
  state.historyEntries = state.historyEntries.filter(isKept);
  return Promise.resolve();
}

function resolveCopy<Value>(value: Value): Promise<Value> {
  return Promise.resolve(structuredClone(value));
}

function listForTicket<Item extends { ticketId: string; createdAt: string }>(
  items: Item[],
  ticketId: string,
): Promise<Item[]> {
  const matching = items
    .filter((item) => item.ticketId === ticketId)
    .sort((first, second) => compareText(first.createdAt, second.createdAt));
  return resolveCopy(matching);
}

function isInScope(
  scope: QuickTixIdentityScope,
  userId: string | null,
  anonymousId: string | null,
): boolean {
  if (userId !== null) return userId === scope.userId;
  return anonymousId !== null && scope.anonymousIds.includes(anonymousId);
}

function matchesTicketQuery(
  ticket: QuickTixTicket,
  query: QuickTixTicketQuery,
): boolean {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId } = query;
  const checks = [
    !reporterScope ||
      isInScope(
        reporterScope,
        ticket.reporterUserId,
        ticket.reporterAnonymousId,
      ),
    !statuses || statuses.includes(ticket.status),
    assigneeId === undefined || ticket.assigneeId === assigneeId,
    tag === undefined || ticket.tags.includes(tag),
    affectedUserId === undefined ||
      ticket.affectedUserIds.includes(affectedUserId),
    !query.after || comparePositions(ticket, query.after) < 0,
  ];
  return checks.every(Boolean);
}

function applyOccurrence(
  ticket: QuickTixTicket,
  { affectedUserId, occurredAt }: QuickTixTicketOccurrence,
): void {
  ticket.occurrenceCount += 1;
  ticket.lastOccurredAt = occurredAt;
  ticket.updatedAt = occurredAt;
  if (affectedUserId && !ticket.affectedUserIds.includes(affectedUserId)) {
    ticket.affectedUserIds.push(affectedUserId);
  }
}

function compareText(first: string, second: string): number {
  if (first === second) return 0;
  return first < second ? -1 : 1;
}

function compareEvents(
  first: QuickTixLogEvent,
  second: QuickTixLogEvent,
): number {
  return (
    compareText(first.occurredAt, second.occurredAt) ||
    compareText(first.eventId, second.eventId)
  );
}

function comparePositions(
  first: QuickTixTicketPosition,
  second: QuickTixTicketPosition,
): number {
  return (
    compareText(first.createdAt, second.createdAt) ||
    compareText(first.ticketId, second.ticketId)
  );
}
