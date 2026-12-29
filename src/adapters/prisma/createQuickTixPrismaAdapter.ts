import {
  QUICKTIX_MAX_STORAGE_WRITE_ATTEMPTS,
  QUICKTIX_TABLE_TICKET_ATTACHMENTS,
  QUICKTIX_TABLE_TICKET_COMMENTS,
  QUICKTIX_TABLE_TICKET_HISTORY,
  QUICKTIX_TABLE_TICKET_TRAIL_EVENTS,
} from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type {
  QuickTixTicket,
  QuickTixTicketHistoryEntry,
} from "../../shared/quickTixTypes";
import type {
  QuickTixIdentityScope,
  QuickTixStorageAdapter,
  QuickTixTicketOccurrence,
  QuickTixTicketQuery,
  QuickTixTicketStoredChanges,
  QuickTixTicketUpdate,
} from "../QuickTixStorageAdapter";
import {
  quickTixCreateTicketRecordMethods,
  type QuickTixIdentityMethods,
  type QuickTixLogEventMethods,
  type QuickTixTicketReadMethods,
  type QuickTixTicketRecordAccess,
  type QuickTixTicketWriteMethods,
} from "../shared/quickTixAdapterMethods";
import {
  QUICKTIX_HISTORY_DEFINITION,
  QUICKTIX_IDENTITY_LINK_DEFINITION,
  QUICKTIX_LOG_EVENT_DEFINITION,
  QUICKTIX_TICKET_DEFINITION,
  quickTixHasErrorCode,
  quickTixListFields,
  quickTixReadRecord,
  type QuickTixRecordDefinition,
} from "../shared/quickTixRecordDefinitions";

/** The operations QuickTix uses on each generated Prisma model. */
export interface QuickTixPrismaDelegate {
  createMany(query: object): PromiseLike<unknown>;
  findMany(query: object): PromiseLike<unknown[]>;
  findUnique(query: object): PromiseLike<unknown>;
  updateMany(query: object): PromiseLike<{ count: number }>;
  deleteMany(query: object): PromiseLike<{ count: number }>;
}

/** The models that `quicktix.prisma` adds to a generated client. */
export interface QuickTixPrismaModels {
  quickTixLogEvent: QuickTixPrismaDelegate;
  quickTixTicket: QuickTixPrismaDelegate;
  quickTixTicketTrailEvent: QuickTixPrismaDelegate;
  quickTixTicketComment: QuickTixPrismaDelegate;
  quickTixTicketAttachment: QuickTixPrismaDelegate;
  quickTixTicketHistoryEntry: QuickTixPrismaDelegate;
  quickTixIdentityLink: QuickTixPrismaDelegate;
}

/** Matches a generated client whose schema includes `quicktix.prisma`. */
export interface QuickTixPrismaClient extends QuickTixPrismaModels {
  $transaction<Result>(
    action: (models: QuickTixPrismaModels) => Promise<Result>,
  ): Promise<Result>;
}

export interface QuickTixPrismaAdapterConfig {
  /** The host app's existing Prisma client. */
  client: QuickTixPrismaClient;
}

const UNIQUE_VIOLATION_CODES = ["P2002"];
const DEADLOCK_CODES = ["P2034"];

/**
 * Stores QuickTix data through Prisma on PostgreSQL or MySQL. Add the models in
 * `schema/quicktix.prisma` to the host app's schema first.
 */
export function createQuickTixPrismaAdapter({
  client,
}: QuickTixPrismaAdapterConfig): QuickTixStorageAdapter {
  return {
    ...createLogEventMethods(client),
    ...createTicketReadMethods(client),
    ...createTicketWriteMethods(client),
    ...quickTixCreateTicketRecordMethods(createRecordAccess(client)),
    ...createIdentityMethods(client),
  };
}

function createLogEventMethods(
  client: QuickTixPrismaClient,
): QuickTixLogEventMethods {
  const { quickTixLogEvent } = client;
  const buildFilter = (scope: QuickTixIdentityScope) =>
    buildScopeFilter(scope, "userId", "anonymousId");
  const deleteWhere = async (where: object) => {
    const { count } = await quickTixLogEvent.deleteMany({ where });
    return count;
  };
  return {
    quickTixInsertLogEvents: (events) =>
      insertRecords(quickTixLogEvent, QUICKTIX_LOG_EVENT_DEFINITION, events),
    async quickTixListLogEvents({ scope, occurredSince, limit }) {
      const rows = await quickTixLogEvent.findMany({
        where: {
          ...buildFilter(scope),
          ...(occurredSince !== null && { occurredAt: { gte: occurredSince } }),
        },
        orderBy: [{ occurredAt: "desc" }, { eventId: "desc" }],
        ...(limit !== null && { take: limit }),
      });
      return readRows(QUICKTIX_LOG_EVENT_DEFINITION, rows);
    },
    quickTixDeleteLogEventsBefore: (cutoff) =>
      deleteWhere({ occurredAt: { lt: cutoff } }),
    quickTixDeleteLogEventsForScope: (scope) => deleteWhere(buildFilter(scope)),
  };
}

function createTicketReadMethods(
  client: QuickTixPrismaClient,
): QuickTixTicketReadMethods {
  return {
    quickTixGetTicket: (ticketId) => findTicket(client, { ticketId }),
    async quickTixListTickets(query) {
      const rows = await client.quickTixTicket.findMany({
        where: buildTicketFilter(query),
        orderBy: [{ createdAt: "desc" }, { ticketId: "desc" }],
        take: query.limit,
      });
      return readRows(QUICKTIX_TICKET_DEFINITION, rows);
    },
  };
}

function createTicketWriteMethods(
  client: QuickTixPrismaClient,
): QuickTixTicketWriteMethods {
  const { quickTixTicket } = client;
  return {
    quickTixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const data = omitNullJson(QUICKTIX_TICKET_DEFINITION, ticket);
        await quickTixTicket.createMany({ data: [data] });
        return "written";
      }),
    quickTixUpdateTicket: (update) =>
      detectConflict(() =>
        runTransaction(client, (models) => updateTicket(models, update)),
      ),
    quickTixRecordTicketOccurrence: (occurrence) =>
      runTransaction(client, (models) => recordOccurrence(models, occurrence)),
    // The schema's relations delete everything attached to the ticket.
    async quickTixDeleteTicket(ticketId) {
      await quickTixTicket.deleteMany({ where: { ticketId } });
    },
  };
}

function createRecordAccess(
  client: QuickTixPrismaClient,
): QuickTixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      insertRecords(findDelegate(client, definition), definition, records),
    async insertWithHistory(definition, record, historyEntry) {
      const { ticketId } = record;
      const outcome = await detectConflict(() =>
        runTransaction(client, async (models) => {
          if (!(await findTicket(models, { ticketId }))) return "missing";
          await findDelegate(models, definition).createMany({
            data: [omitNullJson(definition, record)],
          });
          await insertHistory(models, [historyEntry]);
          return "written";
        }),
      );
      return outcome === "conflict" ? "duplicate" : outcome;
    },
    async listForTicket(definition, ticketId, orderFields) {
      const rows = await findDelegate(client, definition).findMany({
        where: { ticketId },
        orderBy: orderFields.map((field) => ({ [field]: "asc" })),
      });
      return readRows(definition, rows);
    },
  };
}

function findDelegate(
  models: QuickTixPrismaModels,
  { table }: { table: string },
): QuickTixPrismaDelegate {
  const delegates: Record<string, QuickTixPrismaDelegate> = {
    [QUICKTIX_TABLE_TICKET_TRAIL_EVENTS]: models.quickTixTicketTrailEvent,
    [QUICKTIX_TABLE_TICKET_COMMENTS]: models.quickTixTicketComment,
    [QUICKTIX_TABLE_TICKET_ATTACHMENTS]: models.quickTixTicketAttachment,
    [QUICKTIX_TABLE_TICKET_HISTORY]: models.quickTixTicketHistoryEntry,
  };
  const delegate = delegates[table];
  if (delegate) return delegate;
  throw new QuickTixError("invalid_configuration", `No Prisma model: ${table}`);
}

function createIdentityMethods(
  client: QuickTixPrismaClient,
): QuickTixIdentityMethods {
  const { quickTixIdentityLink } = client;
  const definition = QUICKTIX_IDENTITY_LINK_DEFINITION;
  const findLink = async (anonymousId: string) => {
    const rows = await quickTixIdentityLink.findMany({
      where: { anonymousId },
    });
    return readRows(definition, rows)[0] ?? null;
  };
  return {
    quickTixGetIdentityLink: findLink,
    async quickTixInsertIdentityLink(link) {
      await insertRecords(quickTixIdentityLink, definition, [link]);
      const stored = await findLink(link.anonymousId);
      if (stored) return stored;
      throw new QuickTixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async quickTixListLinkedAnonymousIds(userId) {
      const rows = await quickTixIdentityLink.findMany({ where: { userId } });
      return readRows(definition, rows).map((link) => link.anonymousId);
    },
    async quickTixDeleteIdentityLinksForUser(userId) {
      await quickTixIdentityLink.deleteMany({ where: { userId } });
    },
  };
}

/** Skips records whose key is already stored. */
async function insertRecords<StoredRecord>(
  delegate: QuickTixPrismaDelegate,
  definition: QuickTixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  if (records.length === 0) return;
  await delegate.createMany({
    data: records.map((record) => omitNullJson(definition, record)),
    skipDuplicates: true,
  });
}

/** Prisma rejects a plain `null` for JSON columns. Leaving it out stores NULL. */
function omitNullJson<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  record: StoredRecord,
): object {
  const entries = quickTixListFields(definition)
    .filter(([field, kind]) => kind !== "json" || record[field] !== null)
    .map(([field]) => [field, record[field]]);
  return Object.fromEntries(entries) as object;
}

function readRows<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  rows: unknown[],
): StoredRecord[] {
  return (rows as Record<string, unknown>[]).map((row) =>
    quickTixReadRecord(definition, (field) => row[field]),
  );
}

async function detectConflict<Outcome extends string>(
  write: () => Promise<Outcome>,
): Promise<Outcome | "conflict"> {
  try {
    return await write();
  } catch (error) {
    if (quickTixHasErrorCode(error, UNIQUE_VIOLATION_CODES)) return "conflict";
    throw error;
  }
}

/** Repeats the transaction when the database cancels it to break a deadlock. */
async function runTransaction<Result>(
  client: QuickTixPrismaClient,
  action: (models: QuickTixPrismaModels) => Promise<Result>,
): Promise<Result> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await client.$transaction(action);
    } catch (error) {
      const mayRetry =
        attempt < QUICKTIX_MAX_STORAGE_WRITE_ATTEMPTS &&
        quickTixHasErrorCode(error, DEADLOCK_CODES);
      if (!mayRetry) throw error;
    }
  }
}

async function findTicket(
  client: QuickTixPrismaModels,
  where: { ticketId: string } | { openFingerprint: string },
): Promise<QuickTixTicket | null> {
  const row = await client.quickTixTicket.findUnique({ where });
  return readRows(QUICKTIX_TICKET_DEFINITION, row ? [row] : [])[0] ?? null;
}

async function updateTicket(
  models: QuickTixPrismaModels,
  { ticketId, expected, changes, historyEntries }: QuickTixTicketUpdate,
): Promise<"written" | "missing" | "stale"> {
  const { count } = await models.quickTixTicket.updateMany({
    where: { ticketId, ...buildExpectation(expected) },
    data: changes,
  });
  if (count === 0) {
    return (await findTicket(models, { ticketId })) ? "stale" : "missing";
  }
  await insertHistory(models, historyEntries);
  return "written";
}

/** Prisma compares JSON columns only through `equals`. */
function buildExpectation(expected: QuickTixTicketStoredChanges): object {
  const entries = quickTixListFields(QUICKTIX_TICKET_DEFINITION)
    .filter(([field]) => Object.hasOwn(expected, field))
    .map(([field, kind]) => {
      const value = expected[field as keyof QuickTixTicketStoredChanges];
      return [field, kind === "json" ? { equals: value } : value];
    });
  return Object.fromEntries(entries) as object;
}

async function insertHistory(
  models: QuickTixPrismaModels,
  entries: QuickTixTicketHistoryEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  await models.quickTixTicketHistoryEntry.createMany({
    data: entries.map((entry) =>
      omitNullJson(QUICKTIX_HISTORY_DEFINITION, entry),
    ),
  });
}

/**
 * Prisma cannot append to a JSON list in one step. The increment comes first
 * because it locks the ticket until the transaction ends.
 */
async function recordOccurrence(
  models: QuickTixPrismaModels,
  { openFingerprint, affectedUserId, occurredAt }: QuickTixTicketOccurrence,
): Promise<QuickTixTicket | null> {
  const { quickTixTicket } = models;
  const { count } = await quickTixTicket.updateMany({
    where: { openFingerprint },
    data: {
      occurrenceCount: { increment: 1 },
      lastOccurredAt: occurredAt,
      updatedAt: occurredAt,
    },
  });
  if (count === 0) return null;
  const ticket = await findTicket(models, { openFingerprint });
  if (!ticket || affectedUserId === null) return ticket;
  if (ticket.affectedUserIds.includes(affectedUserId)) return ticket;
  const affectedUserIds = [...ticket.affectedUserIds, affectedUserId];
  await quickTixTicket.updateMany({
    where: { ticketId: ticket.ticketId },
    data: { affectedUserIds },
  });
  return { ...ticket, affectedUserIds };
}

function buildScopeFilter(
  { userId, anonymousIds }: QuickTixIdentityScope,
  userField: string,
  anonymousField: string,
): object {
  const ownsAsVisitor = {
    [userField]: null,
    [anonymousField]: { in: anonymousIds },
  };
  if (userId === null) return ownsAsVisitor;
  return { OR: [{ [userField]: userId }, ownsAsVisitor] };
}

function buildTicketFilter(query: QuickTixTicketQuery): object {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  const conditions = [
    reporterScope &&
      buildScopeFilter(reporterScope, "reporterUserId", "reporterAnonymousId"),
    statuses && { status: { in: statuses } },
    assigneeId !== undefined && { assigneeId },
    tag !== undefined && { tags: { array_contains: [tag] } },
    affectedUserId !== undefined && {
      affectedUserIds: { array_contains: [affectedUserId] },
    },
    after && {
      OR: [
        { createdAt: { lt: after.createdAt } },
        { createdAt: after.createdAt, ticketId: { lt: after.ticketId } },
      ],
    },
  ];
  return { AND: conditions.filter(Boolean) };
}
