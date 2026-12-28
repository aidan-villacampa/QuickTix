import {
  QUICKTIX_MAX_STORAGE_WRITE_ATTEMPTS,
  QUICKTIX_TABLE_TICKET_ATTACHMENTS,
  QUICKTIX_TABLE_TICKET_COMMENTS,
  QUICKTIX_TABLE_TICKET_HISTORY,
  QUICKTIX_TABLE_TICKET_TRAIL_EVENTS,
} from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type { QuickTixTicket } from "../../shared/quickTixTypes";
import type {
  QuickTixIdentityScope,
  QuickTixStorageAdapter,
  QuickTixTicketOccurrence,
  QuickTixTicketQuery,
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

/** Matches a generated client whose schema includes `quicktix.prisma`. */
export interface QuickTixPrismaClient {
  quickTixLogEvent: QuickTixPrismaDelegate;
  quickTixTicket: QuickTixPrismaDelegate;
  quickTixTicketTrailEvent: QuickTixPrismaDelegate;
  quickTixTicketComment: QuickTixPrismaDelegate;
  quickTixTicketAttachment: QuickTixPrismaDelegate;
  quickTixTicketHistoryEntry: QuickTixPrismaDelegate;
  quickTixIdentityLink: QuickTixPrismaDelegate;
}

export interface QuickTixPrismaAdapterConfig {
  /** The host app's existing Prisma client. */
  client: QuickTixPrismaClient;
}

const UNIQUE_VIOLATION_CODES = ["P2002"];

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
    quickTixUpdateTicket: (ticketId, changes) =>
      detectConflict(async () => {
        const { count } = await quickTixTicket.updateMany({
          where: { ticketId },
          data: changes,
        });
        return count > 0 ? "written" : "missing";
      }),
    quickTixRecordTicketOccurrence: (occurrence) =>
      recordOccurrence(client, occurrence),
    // The schema's relations delete everything attached to the ticket.
    async quickTixDeleteTicket(ticketId) {
      await quickTixTicket.deleteMany({ where: { ticketId } });
    },
  };
}

function createRecordAccess(
  client: QuickTixPrismaClient,
): QuickTixTicketRecordAccess {
  const delegates: Record<string, QuickTixPrismaDelegate> = {
    [QUICKTIX_TABLE_TICKET_TRAIL_EVENTS]: client.quickTixTicketTrailEvent,
    [QUICKTIX_TABLE_TICKET_COMMENTS]: client.quickTixTicketComment,
    [QUICKTIX_TABLE_TICKET_ATTACHMENTS]: client.quickTixTicketAttachment,
    [QUICKTIX_TABLE_TICKET_HISTORY]: client.quickTixTicketHistoryEntry,
  };
  const findDelegate = ({ table }: { table: string }) => {
    const delegate = delegates[table];
    if (delegate) return delegate;
    throw new QuickTixError(
      "invalid_configuration",
      `No Prisma model: ${table}`,
    );
  };
  return {
    insert: (definition, records) =>
      insertRecords(findDelegate(definition), definition, records),
    async listForTicket(definition, ticketId, orderFields) {
      const rows = await findDelegate(definition).findMany({
        where: { ticketId },
        orderBy: orderFields.map((field) => ({ [field]: "asc" })),
      });
      return readRows(definition, rows);
    },
  };
}

function createIdentityMethods(
  client: QuickTixPrismaClient,
): QuickTixIdentityMethods {
  const { quickTixIdentityLink } = client;
  const definition = QUICKTIX_IDENTITY_LINK_DEFINITION;
  return {
    async quickTixInsertIdentityLink(link) {
      await insertRecords(quickTixIdentityLink, definition, [link]);
      const rows = await quickTixIdentityLink.findMany({
        where: { anonymousId: link.anonymousId },
      });
      const [stored] = readRows(definition, rows);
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

async function findTicket(
  client: QuickTixPrismaClient,
  where: { ticketId: string } | { openFingerprint: string },
): Promise<QuickTixTicket | null> {
  const row = await client.quickTixTicket.findUnique({ where });
  return readRows(QUICKTIX_TICKET_DEFINITION, row ? [row] : [])[0] ?? null;
}

async function recordOccurrence(
  client: QuickTixPrismaClient,
  { openFingerprint, affectedUserId, occurredAt }: QuickTixTicketOccurrence,
): Promise<QuickTixTicket | null> {
  const { count } = await client.quickTixTicket.updateMany({
    where: { openFingerprint },
    data: {
      occurrenceCount: { increment: 1 },
      lastOccurredAt: occurredAt,
      updatedAt: occurredAt,
    },
  });
  if (count === 0) return null;
  if (affectedUserId !== null) {
    await addAffectedUser(client, openFingerprint, affectedUserId);
  }
  return findTicket(client, { openFingerprint });
}

/**
 * Prisma cannot append to a JSON list atomically, so the write only succeeds
 * if the list is still the one that was read, and is repeated otherwise.
 */
async function addAffectedUser(
  client: QuickTixPrismaClient,
  openFingerprint: string,
  userId: string,
): Promise<void> {
  for (
    let attempt = 0;
    attempt < QUICKTIX_MAX_STORAGE_WRITE_ATTEMPTS;
    attempt += 1
  ) {
    const ticket = await findTicket(client, { openFingerprint });
    if (!ticket || ticket.affectedUserIds.includes(userId)) return;
    const { ticketId, affectedUserIds } = ticket;
    const { count } = await client.quickTixTicket.updateMany({
      where: { ticketId, affectedUserIds: { equals: affectedUserIds } },
      data: { affectedUserIds: [...affectedUserIds, userId] },
    });
    if (count > 0) return;
  }
  throw new QuickTixError(
    "storage_failure",
    "The affected user could not be recorded",
  );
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
