import {
  and,
  desc,
  eq,
  getTableColumns,
  getTableName,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type {
  PgColumn,
  PgDatabase,
  PgQueryResultHKT,
  PgTable,
} from "drizzle-orm/pg-core";

import { TIXFIX_STORAGE_INSERT_CHUNK_SIZE } from "../../shared/tixFixConstants";
import { TixFixError } from "../../shared/TixFixError";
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
  tixFixSplitIntoChunks,
  tixFixWithNativeDates,
  type TixFixRecordDefinition,
} from "../shared/tixFixRecordDefinitions";
import {
  tixFixIdentityLinksTable,
  tixFixLogEventsTable,
  tixFixTicketAttachmentsTable,
  tixFixTicketCommentsTable,
  tixFixTicketHistoryTable,
  tixFixTicketsTable,
  tixFixTicketTrailEventsTable,
} from "./tixFixDrizzleTables";

/** Any Drizzle PostgreSQL database, whatever its driver or schema. */
export type TixFixDrizzleDatabase = Pick<
  PgDatabase<PgQueryResultHKT>,
  "select" | "insert" | "update" | "delete"
>;

export interface TixFixDrizzleAdapterConfig {
  /** The host app's existing Drizzle database. */
  database: TixFixDrizzleDatabase;
}

const UNIQUE_VIOLATION_CODES = ["23505"];

const TICKET_RECORD_TABLES: PgTable[] = [
  tixFixTicketTrailEventsTable,
  tixFixTicketCommentsTable,
  tixFixTicketAttachmentsTable,
  tixFixTicketHistoryTable,
];

/**
 * Stores TixFix data through Drizzle on PostgreSQL. Export the `tixFix*Table`
 * definitions from the host app's schema so that Drizzle Kit creates them.
 */
export function createTixFixDrizzleAdapter({
  database,
}: TixFixDrizzleAdapterConfig): TixFixStorageAdapter {
  return {
    ...createLogEventMethods(database),
    ...createTicketReadMethods(database),
    ...createTicketWriteMethods(database),
    ...tixFixCreateTicketRecordMethods(createRecordAccess(database)),
    ...createIdentityMethods(database),
  };
}

function createLogEventMethods(
  database: TixFixDrizzleDatabase,
): TixFixLogEventMethods {
  const table = tixFixLogEventsTable;
  const isInScope = (scope: TixFixIdentityScope) =>
    buildScopeCondition(scope, table.userId, table.anonymousId);
  const deleteWhere = async (condition: SQL | undefined) => {
    const deleted = await database
      .delete(table)
      .where(condition)
      .returning({ eventId: table.eventId });
    return deleted.length;
  };
  return {
    tixFixInsertLogEvents: (events) =>
      insertRecords(database, table, TIXFIX_LOG_EVENT_DEFINITION, events),
    async tixFixListLogEvents({ scope, occurredSince, limit }) {
      const isRecent =
        occurredSince === null
          ? undefined
          : gte(table.occurredAt, new Date(occurredSince));
      const query = database
        .select()
        .from(table)
        .where(and(isInScope(scope), isRecent))
        .orderBy(desc(table.occurredAt), desc(table.eventId))
        .$dynamic();
      const rows = await (limit === null ? query : query.limit(limit));
      return readRows(TIXFIX_LOG_EVENT_DEFINITION, rows);
    },
    tixFixDeleteLogEventsBefore: (cutoff) =>
      deleteWhere(lt(table.occurredAt, new Date(cutoff))),
    tixFixDeleteLogEventsForScope: (scope) => deleteWhere(isInScope(scope)),
  };
}

function createTicketReadMethods(
  database: TixFixDrizzleDatabase,
): TixFixTicketReadMethods {
  const table = tixFixTicketsTable;
  return {
    async tixFixGetTicket(ticketId) {
      const rows = await database
        .select()
        .from(table)
        .where(eq(table.ticketId, ticketId));
      return readRows(TIXFIX_TICKET_DEFINITION, rows)[0] ?? null;
    },
    async tixFixListTickets(query) {
      const rows = await database
        .select()
        .from(table)
        .where(buildTicketCondition(query))
        .orderBy(desc(table.createdAt), desc(table.ticketId))
        .limit(query.limit);
      return readRows(TIXFIX_TICKET_DEFINITION, rows);
    },
  };
}

function createTicketWriteMethods(
  database: TixFixDrizzleDatabase,
): TixFixTicketWriteMethods {
  const table = tixFixTicketsTable;
  return {
    async tixFixInsertTicket(ticket) {
      const row = tixFixWithNativeDates(TIXFIX_TICKET_DEFINITION, ticket);
      const inserted = await database
        .insert(table)
        .values(row as typeof table.$inferInsert)
        .onConflictDoNothing({ target: table.openFingerprint })
        .returning({ ticketId: table.ticketId });
      return inserted.length > 0 ? "written" : "conflict";
    },
    async tixFixUpdateTicket(ticketId, changes) {
      try {
        const updated = await database
          .update(table)
          .set(tixFixWithNativeDates(TIXFIX_TICKET_DEFINITION, changes))
          .where(eq(table.ticketId, ticketId))
          .returning({ ticketId: table.ticketId });
        return updated.length > 0 ? "written" : "missing";
      } catch (error) {
        if (tixFixHasErrorCode(error, UNIQUE_VIOLATION_CODES))
          return "conflict";
        throw error;
      }
    },
    tixFixRecordTicketOccurrence: (occurrence) =>
      recordOccurrence(database, occurrence),
    // Foreign keys delete everything attached to the ticket.
    async tixFixDeleteTicket(ticketId) {
      await database.delete(table).where(eq(table.ticketId, ticketId));
    },
  };
}

function createRecordAccess(
  database: TixFixDrizzleDatabase,
): TixFixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      insertRecords(database, findTable(definition), definition, records),
    async listForTicket(definition, ticketId, orderFields) {
      const table = findTable(definition);
      const columns = getTableColumns(table) as Record<string, PgColumn>;
      // Drizzle parses JSON strings a second time, which would turn the title
      // "123" into a number. Reading JSON columns as text avoids that.
      const selection = tixFixListFields(definition).map(([field, kind]) => {
        const column = sql`${columns[field]}`;
        return [field, kind === "json" ? sql`${column}::text` : columns[field]];
      });
      const rows = await database
        .select(Object.fromEntries(selection) as Record<string, PgColumn>)
        .from(table)
        .where(sql`${columns["ticketId"]} = ${ticketId}`)
        .orderBy(...orderFields.map((field) => sql`${columns[field]}`));
      return readRows(
        definition,
        rows,
        (text) => JSON.parse(String(text)) as unknown,
      );
    },
  };
}

function findTable({ table }: { table: string }): PgTable {
  const match = TICKET_RECORD_TABLES.find(
    (candidate) => getTableName(candidate) === table,
  );
  if (match) return match;
  throw new TixFixError("invalid_configuration", `No Drizzle table: ${table}`);
}

function createIdentityMethods(
  database: TixFixDrizzleDatabase,
): TixFixIdentityMethods {
  const table = tixFixIdentityLinksTable;
  return {
    async tixFixInsertIdentityLink(link) {
      await insertRecords(database, table, TIXFIX_IDENTITY_LINK_DEFINITION, [
        link,
      ]);
      const rows = await database
        .select()
        .from(table)
        .where(eq(table.anonymousId, link.anonymousId));
      const [stored] = readRows(TIXFIX_IDENTITY_LINK_DEFINITION, rows);
      if (stored) return stored;
      throw new TixFixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async tixFixListLinkedAnonymousIds(userId) {
      const rows = await database
        .select({ anonymousId: table.anonymousId })
        .from(table)
        .where(eq(table.userId, userId));
      return rows.map((row) => row.anonymousId);
    },
    async tixFixDeleteIdentityLinksForUser(userId) {
      await database.delete(table).where(eq(table.userId, userId));
    },
  };
}

/** Skips records whose key is already stored. */
async function insertRecords<StoredRecord>(
  database: TixFixDrizzleDatabase,
  table: PgTable,
  definition: TixFixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  const chunks = tixFixSplitIntoChunks(
    records,
    TIXFIX_STORAGE_INSERT_CHUNK_SIZE,
  );
  for (const chunk of chunks) {
    const rows = chunk.map((record) =>
      tixFixWithNativeDates(definition, record),
    );
    await database.insert(table).values(rows).onConflictDoNothing();
  }
}

function readRows<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  rows: Record<string, unknown>[],
  readJson?: (value: unknown) => unknown,
): StoredRecord[] {
  return rows.map((row) =>
    tixFixReadRecord(definition, (field) => row[field], readJson),
  );
}

function buildScopeCondition(
  { userId, anonymousIds }: TixFixIdentityScope,
  userColumn: PgColumn,
  anonymousColumn: PgColumn,
): SQL | undefined {
  const ownsAsVisitor = and(
    isNull(userColumn),
    inArray(anonymousColumn, anonymousIds),
  );
  if (userId === null) return ownsAsVisitor;
  return or(eq(userColumn, userId), ownsAsVisitor);
}

function buildTicketCondition(query: TixFixTicketQuery): SQL | undefined {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  const table = tixFixTicketsTable;
  return and(
    reporterScope &&
      buildScopeCondition(
        reporterScope,
        table.reporterUserId,
        table.reporterAnonymousId,
      ),
    statuses && inArray(table.status, statuses),
    assigneeId === undefined ? undefined : eq(table.assigneeId, assigneeId),
    tag === undefined ? undefined : listContains(table.tags, tag),
    affectedUserId === undefined
      ? undefined
      : listContains(table.affectedUserIds, affectedUserId),
    after &&
      or(
        lt(table.createdAt, new Date(after.createdAt)),
        and(
          eq(table.createdAt, new Date(after.createdAt)),
          lt(table.ticketId, after.ticketId),
        ),
      ),
  );
}

function listContains(column: PgColumn, value: string): SQL {
  return sql`${column} @> jsonb_build_array(${value}::text)`;
}

async function recordOccurrence(
  database: TixFixDrizzleDatabase,
  { openFingerprint, affectedUserId, occurredAt }: TixFixTicketOccurrence,
) {
  const table = tixFixTicketsTable;
  const column = table.affectedUserIds;
  const rows = await database
    .update(table)
    .set({
      occurrenceCount: sql`${table.occurrenceCount} + 1`,
      lastOccurredAt: new Date(occurredAt),
      updatedAt: new Date(occurredAt),
      ...(affectedUserId !== null && {
        affectedUserIds: sql`CASE WHEN ${listContains(column, affectedUserId)} THEN ${column} ELSE ${column} || jsonb_build_array(${affectedUserId}::text) END`,
      }),
    })
    .where(eq(table.openFingerprint, openFingerprint))
    .returning();
  return readRows(TIXFIX_TICKET_DEFINITION, rows)[0] ?? null;
}
