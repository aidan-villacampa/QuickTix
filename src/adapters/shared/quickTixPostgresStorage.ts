import {
  QUICKTIX_TABLE_TICKET_HISTORY,
  QUICKTIX_TABLE_TICKETS,
} from "../../shared/quickTixConstants";
import type {
  QuickTixStorageAdapter,
  QuickTixTicketUpdate,
} from "../QuickTixStorageAdapter";
import type { QuickTixTicketRecordAccess } from "./quickTixAdapterMethods";
import {
  QUICKTIX_HISTORY_DEFINITION,
  QUICKTIX_TICKET_DEFINITION,
  quickTixHasErrorCode,
  quickTixToColumnName,
  quickTixToColumns,
  type QuickTixRecordDefinition,
} from "./quickTixRecordDefinitions";
import {
  quickTixDetectConflict,
  quickTixReadRows,
  quickTixSelectList,
  QuickTixSqlStatement,
  type QuickTixSqlDialect,
  type QuickTixSqlWrites,
} from "./quickTixSqlDialect";

const UNIQUE_VIOLATION_CODES = ["23505"];

export function quickTixCreatePostgresDialect(
  run: QuickTixSqlDialect["run"],
): QuickTixSqlDialect {
  return {
    run,
    placeholder: (position) => `$${position}`,
    writeJson: (placeholder) => `${placeholder}::text::jsonb`,
    readJson: (column) => `${column}::text`,
    listContains: (column, placeholder) =>
      `${column} @> jsonb_build_array(${placeholder}::text)`,
    skipDuplicates: (keyColumn) => `ON CONFLICT (${keyColumn}) DO NOTHING`,
    isUniqueViolation: (error) =>
      quickTixHasErrorCode(error, UNIQUE_VIOLATION_CODES),
  };
}

/**
 * Writes that must happen completely or not at all. Each is one statement, so
 * it needs neither a transaction nor a connection of its own.
 */
export function quickTixCreatePostgresWrites(
  dialect: QuickTixSqlDialect,
): QuickTixSqlWrites {
  return {
    updateTicket: (update) => updateTicket(dialect, update),
    recordOccurrence: (occurrence) => recordOccurrence(dialect, occurrence),
    insertWithHistory: (definition, record, historyEntry) =>
      insertWithHistory(dialect, definition, record, historyEntry),
  };
}

async function updateTicket(
  dialect: QuickTixSqlDialect,
  { ticketId, expected, changes, historyEntries }: QuickTixTicketUpdate,
): ReturnType<QuickTixStorageAdapter["quickTixUpdateTicket"]> {
  const statement = new QuickTixSqlStatement(dialect);
  const assignments = statement.bindFields(
    QUICKTIX_TICKET_DEFINITION,
    changes,
    (column, value) => `${column} = ${value}`,
  );
  const conditions = [
    `ticket_id = ${statement.bind(ticketId)}`,
    ...statement.bindFields(
      QUICKTIX_TICKET_DEFINITION,
      expected,
      (column, value) => `${column} IS NOT DISTINCT FROM ${value}`,
    ),
  ];
  const entries = historyEntries.map((entry) =>
    quickTixToColumns(QUICKTIX_HISTORY_DEFINITION, entry),
  );
  const text = `WITH changed AS (
    UPDATE ${QUICKTIX_TABLE_TICKETS} SET ${assignments.join(", ")}
    WHERE ${conditions.join(" AND ")} RETURNING ticket_id
  ), recorded AS (${insertHistoryAfter(statement, "changed", entries)})
  SELECT ticket_id FROM changed`;
  return quickTixDetectConflict(dialect, async () => {
    const { rows } = await statement.run(text);
    if (rows.length > 0) return "written";
    return (await hasTicket(dialect, ticketId)) ? "stale" : "missing";
  });
}

async function recordOccurrence(
  dialect: QuickTixSqlDialect,
  {
    openFingerprint,
    affectedUserId,
    occurredAt,
  }: Parameters<QuickTixStorageAdapter["quickTixRecordTicketOccurrence"]>[0],
): ReturnType<QuickTixStorageAdapter["quickTixRecordTicketOccurrence"]> {
  const statement = new QuickTixSqlStatement(dialect);
  const assignments = [
    "occurrence_count = occurrence_count + 1",
    `last_occurred_at = ${statement.bind(occurredAt)}`,
    `updated_at = ${statement.bind(occurredAt)}`,
  ];
  if (affectedUserId !== null) {
    const column = "affected_user_ids";
    const userId = statement.bind(affectedUserId);
    assignments.push(
      `${column} = CASE WHEN ${dialect.listContains(column, userId)} THEN ${column} ELSE ${column} || jsonb_build_array(${userId}::text) END`,
    );
  }
  // Reading the ticket afterwards could find one that another request opened.
  const { rows } = await statement.run(
    `UPDATE ${QUICKTIX_TABLE_TICKETS} SET ${assignments.join(", ")} WHERE open_fingerprint = ${statement.bind(openFingerprint)} RETURNING ${quickTixSelectList(dialect, QUICKTIX_TICKET_DEFINITION)}`,
  );
  return quickTixReadRows(QUICKTIX_TICKET_DEFINITION, rows)[0] ?? null;
}

async function insertWithHistory<StoredRecord extends { ticketId: string }>(
  dialect: QuickTixSqlDialect,
  definition: QuickTixRecordDefinition<StoredRecord>,
  record: StoredRecord,
  historyEntry: Parameters<QuickTixTicketRecordAccess["insertWithHistory"]>[2],
): ReturnType<QuickTixTicketRecordAccess["insertWithHistory"]> {
  const { table, keys } = definition;
  const statement = new QuickTixSqlStatement(dialect);
  const row = statement.bindField(
    quickTixToColumns(definition, record),
    "json",
  );
  const ticketId = statement.bind(record.ticketId);
  const entry = quickTixToColumns(QUICKTIX_HISTORY_DEFINITION, historyEntry);
  const { rows } = await statement.run(`WITH inserted AS (
    INSERT INTO ${table}
    SELECT (jsonb_populate_record(NULL::${table}, ${row})).*
    WHERE EXISTS (SELECT 1 FROM ${QUICKTIX_TABLE_TICKETS} WHERE ticket_id = ${ticketId})
    ${dialect.skipDuplicates(keys.map(quickTixToColumnName).join(", "))}
    RETURNING ticket_id
  ), recorded AS (${insertHistoryAfter(statement, "inserted", [entry])})
  SELECT ticket_id FROM inserted`);
  if (rows.length > 0) return "written";
  return (await hasTicket(dialect, record.ticketId)) ? "duplicate" : "missing";
}

/** Adds history only if the step called `source` changed something. */
function insertHistoryAfter(
  statement: QuickTixSqlStatement,
  source: string,
  entries: Record<string, unknown>[],
): string {
  const table = QUICKTIX_TABLE_TICKET_HISTORY;
  return `INSERT INTO ${table}
    SELECT * FROM jsonb_populate_recordset(NULL::${table}, ${statement.bindField(entries, "json")})
    WHERE EXISTS (SELECT 1 FROM ${source})`;
}

async function hasTicket(
  dialect: QuickTixSqlDialect,
  ticketId: string,
): Promise<boolean> {
  const statement = new QuickTixSqlStatement(dialect);
  const { rows } = await statement.run(
    `SELECT ticket_id FROM ${QUICKTIX_TABLE_TICKETS} WHERE ticket_id = ${statement.bind(ticketId)}`,
  );
  return rows.length > 0;
}
