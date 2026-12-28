import {
  TIXFIX_MAX_STORAGE_WRITE_ATTEMPTS,
  TIXFIX_TABLE_TICKET_ATTACHMENTS,
  TIXFIX_TABLE_TICKET_COMMENTS,
  TIXFIX_TABLE_TICKET_HISTORY,
  TIXFIX_TABLE_TICKET_TRAIL_EVENTS,
} from "../../shared/tixFixConstants";
import { TixFixError } from "../../shared/TixFixError";
import type { TixFixTicket } from "../../shared/tixFixTypes";
import type {
  TixFixIdentityScope,
  TixFixStorageAdapter,
  TixFixTicketOccurrence,
  TixFixTicketQuery,
} from "../TixFixStorageAdapter";
import {
  tixFixCreateTicketRecordMethods,
  type TixFixIdentityMethods,
  type TixFixLogEventMethods,
  type TixFixTicketReadMethods,
  type TixFixTicketRecordAccess,
  type TixFixTicketWriteMethods,
} from "../shared/tixFixAdapterMethods";
import {
  TIXFIX_IDENTITY_LINK_DEFINITION,
  TIXFIX_LOG_EVENT_DEFINITION,
  TIXFIX_TICKET_DEFINITION,
  tixFixHasErrorCode,
  tixFixListFields,
  tixFixReadRecord,
  type TixFixRecordDefinition,
} from "../shared/tixFixRecordDefinitions";

/** The operations TixFix uses on each generated Prisma model. */
export interface TixFixPrismaDelegate {
  createMany(query: object): PromiseLike<unknown>;
  findMany(query: object): PromiseLike<unknown[]>;
  findUnique(query: object): PromiseLike<unknown>;
  updateMany(query: object): PromiseLike<{ count: number }>;
  deleteMany(query: object): PromiseLike<{ count: number }>;
}

/** Matches a generated client whose schema includes `tixfix.prisma`. */
export interface TixFixPrismaClient {
  tixFixLogEvent: TixFixPrismaDelegate;
  tixFixTicket: TixFixPrismaDelegate;
  tixFixTicketTrailEvent: TixFixPrismaDelegate;
  tixFixTicketComment: TixFixPrismaDelegate;
  tixFixTicketAttachment: TixFixPrismaDelegate;
  tixFixTicketHistoryEntry: TixFixPrismaDelegate;
  tixFixIdentityLink: TixFixPrismaDelegate;
}

export interface TixFixPrismaAdapterConfig {
  /** The host app's existing Prisma client. */
  client: TixFixPrismaClient;
}

const UNIQUE_VIOLATION_CODES = ["P2002"];

/**
 * Stores TixFix data through Prisma on PostgreSQL or MySQL. Add the models in
 * `schema/tixfix.prisma` to the host app's schema first.
 */
export function createTixFixPrismaAdapter({
  client,
}: TixFixPrismaAdapterConfig): TixFixStorageAdapter {
  return {
    ...createLogEventMethods(client),
    ...createTicketReadMethods(client),
    ...createTicketWriteMethods(client),
    ...tixFixCreateTicketRecordMethods(createRecordAccess(client)),
    ...createIdentityMethods(client),
  };
}

function createLogEventMethods(
  client: TixFixPrismaClient,
): TixFixLogEventMethods {
  const { tixFixLogEvent } = client;
  const buildFilter = (scope: TixFixIdentityScope) =>
    buildScopeFilter(scope, "userId", "anonymousId");
  const deleteWhere = async (where: object) => {
    const { count } = await tixFixLogEvent.deleteMany({ where });
    return count;
  };
  return {
    tixFixInsertLogEvents: (events) =>
      insertRecords(tixFixLogEvent, TIXFIX_LOG_EVENT_DEFINITION, events),
    async tixFixListLogEvents({ scope, occurredSince, limit }) {
      const rows = await tixFixLogEvent.findMany({
        where: {
          ...buildFilter(scope),
          ...(occurredSince !== null && { occurredAt: { gte: occurredSince } }),
        },
        orderBy: [{ occurredAt: "desc" }, { eventId: "desc" }],
        ...(limit !== null && { take: limit }),
      });
      return readRows(TIXFIX_LOG_EVENT_DEFINITION, rows);
    },
    tixFixDeleteLogEventsBefore: (cutoff) =>
      deleteWhere({ occurredAt: { lt: cutoff } }),
    tixFixDeleteLogEventsForScope: (scope) => deleteWhere(buildFilter(scope)),
  };
}

function createTicketReadMethods(
  client: TixFixPrismaClient,
): TixFixTicketReadMethods {
  return {
    tixFixGetTicket: (ticketId) => findTicket(client, { ticketId }),
    async tixFixListTickets(query) {
      const rows = await client.tixFixTicket.findMany({
        where: buildTicketFilter(query),
        orderBy: [{ createdAt: "desc" }, { ticketId: "desc" }],
        take: query.limit,
      });
      return readRows(TIXFIX_TICKET_DEFINITION, rows);
    },
  };
}

function createTicketWriteMethods(
  client: TixFixPrismaClient,
): TixFixTicketWriteMethods {
  const { tixFixTicket } = client;
  return {
    tixFixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const data = omitNullJson(TIXFIX_TICKET_DEFINITION, ticket);
        await tixFixTicket.createMany({ data: [data] });
        return "written";
      }),
    tixFixUpdateTicket: (ticketId, changes) =>
      detectConflict(async () => {
        const { count } = await tixFixTicket.updateMany({
          where: { ticketId },
          data: changes,
        });
        return count > 0 ? "written" : "missing";
      }),
    tixFixRecordTicketOccurrence: (occurrence) =>
      recordOccurrence(client, occurrence),
    // The schema's relations delete everything attached to the ticket.
    async tixFixDeleteTicket(ticketId) {
      await tixFixTicket.deleteMany({ where: { ticketId } });
    },
  };
}

function createRecordAccess(
  client: TixFixPrismaClient,
): TixFixTicketRecordAccess {
  const delegates: Record<string, TixFixPrismaDelegate> = {
    [TIXFIX_TABLE_TICKET_TRAIL_EVENTS]: client.tixFixTicketTrailEvent,
    [TIXFIX_TABLE_TICKET_COMMENTS]: client.tixFixTicketComment,
    [TIXFIX_TABLE_TICKET_ATTACHMENTS]: client.tixFixTicketAttachment,
    [TIXFIX_TABLE_TICKET_HISTORY]: client.tixFixTicketHistoryEntry,
  };
  const findDelegate = ({ table }: { table: string }) => {
    const delegate = delegates[table];
    if (delegate) return delegate;
    throw new TixFixError("invalid_configuration", `No Prisma model: ${table}`);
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
  client: TixFixPrismaClient,
): TixFixIdentityMethods {
  const { tixFixIdentityLink } = client;
  const definition = TIXFIX_IDENTITY_LINK_DEFINITION;
  return {
    async tixFixInsertIdentityLink(link) {
      await insertRecords(tixFixIdentityLink, definition, [link]);
      const rows = await tixFixIdentityLink.findMany({
        where: { anonymousId: link.anonymousId },
      });
      const [stored] = readRows(definition, rows);
      if (stored) return stored;
      throw new TixFixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async tixFixListLinkedAnonymousIds(userId) {
      const rows = await tixFixIdentityLink.findMany({ where: { userId } });
      return readRows(definition, rows).map((link) => link.anonymousId);
    },
    async tixFixDeleteIdentityLinksForUser(userId) {
      await tixFixIdentityLink.deleteMany({ where: { userId } });
    },
  };
}

/** Skips records whose key is already stored. */
async function insertRecords<StoredRecord>(
  delegate: TixFixPrismaDelegate,
  definition: TixFixRecordDefinition<StoredRecord>,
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
  definition: TixFixRecordDefinition<StoredRecord>,
  record: StoredRecord,
): object {
  const entries = tixFixListFields(definition)
    .filter(([field, kind]) => kind !== "json" || record[field] !== null)
    .map(([field]) => [field, record[field]]);
  return Object.fromEntries(entries) as object;
}

function readRows<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  rows: unknown[],
): StoredRecord[] {
  return (rows as Record<string, unknown>[]).map((row) =>
    tixFixReadRecord(definition, (field) => row[field]),
  );
}

async function detectConflict<Outcome extends string>(
  write: () => Promise<Outcome>,
): Promise<Outcome | "conflict"> {
  try {
    return await write();
  } catch (error) {
    if (tixFixHasErrorCode(error, UNIQUE_VIOLATION_CODES)) return "conflict";
    throw error;
  }
}

async function findTicket(
  client: TixFixPrismaClient,
  where: { ticketId: string } | { openFingerprint: string },
): Promise<TixFixTicket | null> {
  const row = await client.tixFixTicket.findUnique({ where });
  return readRows(TIXFIX_TICKET_DEFINITION, row ? [row] : [])[0] ?? null;
}

async function recordOccurrence(
  client: TixFixPrismaClient,
  { openFingerprint, affectedUserId, occurredAt }: TixFixTicketOccurrence,
): Promise<TixFixTicket | null> {
  const { count } = await client.tixFixTicket.updateMany({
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
  client: TixFixPrismaClient,
  openFingerprint: string,
  userId: string,
): Promise<void> {
  for (
    let attempt = 0;
    attempt < TIXFIX_MAX_STORAGE_WRITE_ATTEMPTS;
    attempt += 1
  ) {
    const ticket = await findTicket(client, { openFingerprint });
    if (!ticket || ticket.affectedUserIds.includes(userId)) return;
    const { ticketId, affectedUserIds } = ticket;
    const { count } = await client.tixFixTicket.updateMany({
      where: { ticketId, affectedUserIds: { equals: affectedUserIds } },
      data: { affectedUserIds: [...affectedUserIds, userId] },
    });
    if (count > 0) return;
  }
  throw new TixFixError(
    "storage_failure",
    "The affected user could not be recorded",
  );
}

function buildScopeFilter(
  { userId, anonymousIds }: TixFixIdentityScope,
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

function buildTicketFilter(query: TixFixTicketQuery): object {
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
