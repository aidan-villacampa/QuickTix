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

import { QUICKTIX_STORAGE_INSERT_CHUNK_SIZE } from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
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
  quickTixSplitIntoChunks,
  quickTixWithNativeDates,
  type QuickTixRecordDefinition,
} from "../shared/quickTixRecordDefinitions";
import {
  quickTixIdentityLinksTable,
  quickTixLogEventsTable,
  quickTixTicketAttachmentsTable,
  quickTixTicketCommentsTable,
  quickTixTicketHistoryTable,
  quickTixTicketsTable,
  quickTixTicketTrailEventsTable,
} from "./quickTixDrizzleTables";

/** Any Drizzle PostgreSQL database, whatever its driver or schema. */
export type QuickTixDrizzleDatabase = Pick<
  PgDatabase<PgQueryResultHKT>,
  "select" | "insert" | "update" | "delete"
>;

export interface QuickTixDrizzleAdapterConfig {
  /** The host app's existing Drizzle database. */
  database: QuickTixDrizzleDatabase;
}

const UNIQUE_VIOLATION_CODES = ["23505"];

const TICKET_RECORD_TABLES: PgTable[] = [
  quickTixTicketTrailEventsTable,
  quickTixTicketCommentsTable,
  quickTixTicketAttachmentsTable,
  quickTixTicketHistoryTable,
];

/**
 * Stores QuickTix data through Drizzle on PostgreSQL. Export the `quickTix*Table`
 * definitions from the host app's schema so that Drizzle Kit creates them.
 */
export function createQuickTixDrizzleAdapter({
  database,
}: QuickTixDrizzleAdapterConfig): QuickTixStorageAdapter {
  return {
    ...createLogEventMethods(database),
    ...createTicketReadMethods(database),
    ...createTicketWriteMethods(database),
    ...quickTixCreateTicketRecordMethods(createRecordAccess(database)),
    ...createIdentityMethods(database),
  };
}

function createLogEventMethods(
  database: QuickTixDrizzleDatabase,
): QuickTixLogEventMethods {
  const table = quickTixLogEventsTable;
  const isInScope = (scope: QuickTixIdentityScope) =>
    buildScopeCondition(scope, table.userId, table.anonymousId);
  const deleteWhere = async (condition: SQL | undefined) => {
    const deleted = await database
      .delete(table)
      .where(condition)
      .returning({ eventId: table.eventId });
    return deleted.length;
  };
  return {
    quickTixInsertLogEvents: (events) =>
      insertRecords(database, table, QUICKTIX_LOG_EVENT_DEFINITION, events),
    async quickTixListLogEvents({ scope, occurredSince, limit }) {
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
      return readRows(QUICKTIX_LOG_EVENT_DEFINITION, rows);
    },
    quickTixDeleteLogEventsBefore: (cutoff) =>
      deleteWhere(lt(table.occurredAt, new Date(cutoff))),
    quickTixDeleteLogEventsForScope: (scope) => deleteWhere(isInScope(scope)),
  };
}

function createTicketReadMethods(
  database: QuickTixDrizzleDatabase,
): QuickTixTicketReadMethods {
  const table = quickTixTicketsTable;
  return {
    async quickTixGetTicket(ticketId) {
      const rows = await database
        .select()
        .from(table)
        .where(eq(table.ticketId, ticketId));
      return readRows(QUICKTIX_TICKET_DEFINITION, rows)[0] ?? null;
    },
    async quickTixListTickets(query) {
      const rows = await database
        .select()
        .from(table)
        .where(buildTicketCondition(query))
        .orderBy(desc(table.createdAt), desc(table.ticketId))
        .limit(query.limit);
      return readRows(QUICKTIX_TICKET_DEFINITION, rows);
    },
  };
}

function createTicketWriteMethods(
  database: QuickTixDrizzleDatabase,
): QuickTixTicketWriteMethods {
  const table = quickTixTicketsTable;
  return {
    async quickTixInsertTicket(ticket) {
      const row = quickTixWithNativeDates(QUICKTIX_TICKET_DEFINITION, ticket);
      const inserted = await database
        .insert(table)
        .values(row as typeof table.$inferInsert)
        .onConflictDoNothing({ target: table.openFingerprint })
        .returning({ ticketId: table.ticketId });
      return inserted.length > 0 ? "written" : "conflict";
    },
    async quickTixUpdateTicket(ticketId, changes) {
      try {
        const updated = await database
          .update(table)
          .set(quickTixWithNativeDates(QUICKTIX_TICKET_DEFINITION, changes))
          .where(eq(table.ticketId, ticketId))
          .returning({ ticketId: table.ticketId });
        return updated.length > 0 ? "written" : "missing";
      } catch (error) {
        if (quickTixHasErrorCode(error, UNIQUE_VIOLATION_CODES))
          return "conflict";
        throw error;
      }
    },
    quickTixRecordTicketOccurrence: (occurrence) =>
      recordOccurrence(database, occurrence),
    // Foreign keys delete everything attached to the ticket.
    async quickTixDeleteTicket(ticketId) {
      await database.delete(table).where(eq(table.ticketId, ticketId));
    },
  };
}

function createRecordAccess(
  database: QuickTixDrizzleDatabase,
): QuickTixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      insertRecords(database, findTable(definition), definition, records),
    async listForTicket(definition, ticketId, orderFields) {
      const table = findTable(definition);
      const columns = getTableColumns(table) as Record<string, PgColumn>;
      // Drizzle parses JSON strings a second time, which would turn the title
      // "123" into a number. Reading JSON columns as text avoids that.
      const selection = quickTixListFields(definition).map(([field, kind]) => {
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
  throw new QuickTixError(
    "invalid_configuration",
    `No Drizzle table: ${table}`,
  );
}

function createIdentityMethods(
  database: QuickTixDrizzleDatabase,
): QuickTixIdentityMethods {
  const table = quickTixIdentityLinksTable;
  return {
    async quickTixInsertIdentityLink(link) {
      await insertRecords(database, table, QUICKTIX_IDENTITY_LINK_DEFINITION, [
        link,
      ]);
      const rows = await database
        .select()
        .from(table)
        .where(eq(table.anonymousId, link.anonymousId));
      const [stored] = readRows(QUICKTIX_IDENTITY_LINK_DEFINITION, rows);
      if (stored) return stored;
      throw new QuickTixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async quickTixListLinkedAnonymousIds(userId) {
      const rows = await database
        .select({ anonymousId: table.anonymousId })
        .from(table)
        .where(eq(table.userId, userId));
      return rows.map((row) => row.anonymousId);
    },
    async quickTixDeleteIdentityLinksForUser(userId) {
      await database.delete(table).where(eq(table.userId, userId));
    },
  };
}

/** Skips records whose key is already stored. */
async function insertRecords<StoredRecord>(
  database: QuickTixDrizzleDatabase,
  table: PgTable,
  definition: QuickTixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  const chunks = quickTixSplitIntoChunks(
    records,
    QUICKTIX_STORAGE_INSERT_CHUNK_SIZE,
  );
  for (const chunk of chunks) {
    const rows = chunk.map((record) =>
      quickTixWithNativeDates(definition, record),
    );
    await database.insert(table).values(rows).onConflictDoNothing();
  }
}

function readRows<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  rows: Record<string, unknown>[],
  readJson?: (value: unknown) => unknown,
): StoredRecord[] {
  return rows.map((row) =>
    quickTixReadRecord(definition, (field) => row[field], readJson),
  );
}

function buildScopeCondition(
  { userId, anonymousIds }: QuickTixIdentityScope,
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

function buildTicketCondition(query: QuickTixTicketQuery): SQL | undefined {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  const table = quickTixTicketsTable;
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
  database: QuickTixDrizzleDatabase,
  { openFingerprint, affectedUserId, occurredAt }: QuickTixTicketOccurrence,
) {
  const table = quickTixTicketsTable;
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
  return readRows(QUICKTIX_TICKET_DEFINITION, rows)[0] ?? null;
}
