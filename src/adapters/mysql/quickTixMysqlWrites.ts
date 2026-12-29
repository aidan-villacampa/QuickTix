import {
  QUICKTIX_MAX_STORAGE_WRITE_ATTEMPTS,
  QUICKTIX_TABLE_TICKETS,
} from "../../shared/quickTixConstants";
import type {
  QuickTixTicket,
  QuickTixTicketHistoryEntry,
} from "../../shared/quickTixTypes";
import type {
  QuickTixTicketOccurrence,
  QuickTixTicketStoredChanges,
  QuickTixTicketUpdate,
} from "../QuickTixStorageAdapter";
import { quickTixApplyOccurrence } from "../shared/quickTixOccurrence";
import {
  QUICKTIX_HISTORY_DEFINITION,
  QUICKTIX_TICKET_DEFINITION,
  quickTixHasErrorCode,
  quickTixHoldsValues,
} from "../shared/quickTixRecordDefinitions";
import {
  quickTixDetectConflict,
  quickTixInsertRows,
  quickTixSelectRows,
  QuickTixSqlStatement,
  type QuickTixSqlDialect,
  type QuickTixSqlWrites,
} from "../shared/quickTixSqlDialect";
import type {
  QuickTixMysqlExecutor,
  QuickTixMysqlPool,
} from "./createQuickTixMysqlAdapter";

const DEADLOCK_CODES = ["ER_LOCK_DEADLOCK"];

type Transact = <Result>(
  action: (dialect: QuickTixSqlDialect) => Promise<Result>,
) => Promise<Result>;

/**
 * Writes that must happen completely or not at all. MySQL needs a transaction
 * for this. Each one locks the ticket first, so nothing can change in between.
 */
export function quickTixCreateMysqlWrites(
  pool: QuickTixMysqlPool,
  createDialect: (executor: QuickTixMysqlExecutor) => QuickTixSqlDialect,
): QuickTixSqlWrites {
  const poolDialect = createDialect(pool);
  const transact: Transact = (action) =>
    runTransaction(pool, (connection) => action(createDialect(connection)));
  return {
    updateTicket: (update) =>
      quickTixDetectConflict(poolDialect, () =>
        transact((dialect) => updateTicket(dialect, update)),
      ),
    recordOccurrence: (occurrence) =>
      transact((dialect) => recordOccurrence(dialect, occurrence)),
    async insertWithHistory(definition, record, historyEntry) {
      const { ticketId } = record;
      const outcome = await quickTixDetectConflict(poolDialect, () =>
        transact(async (dialect) => {
          const ticket = await lockTicket(dialect, "ticket_id", ticketId);
          if (!ticket) return "missing";
          await quickTixInsertRows(dialect, definition, [record]);
          await insertHistory(dialect, [historyEntry]);
          return "written";
        }),
      );
      return outcome === "conflict" ? "duplicate" : outcome;
    },
  };
}

async function updateTicket(
  dialect: QuickTixSqlDialect,
  { ticketId, expected, changes, historyEntries }: QuickTixTicketUpdate,
): Promise<"written" | "missing" | "stale"> {
  const ticket = await lockTicket(dialect, "ticket_id", ticketId);
  if (!ticket) return "missing";
  if (!quickTixHoldsValues(ticket, expected)) return "stale";
  await writeTicket(dialect, ticketId, changes);
  await insertHistory(dialect, historyEntries);
  return "written";
}

async function recordOccurrence(
  dialect: QuickTixSqlDialect,
  occurrence: QuickTixTicketOccurrence,
): Promise<QuickTixTicket | null> {
  const { openFingerprint } = occurrence;
  const ticket = await lockTicket(dialect, "open_fingerprint", openFingerprint);
  if (!ticket) return null;
  const changes = quickTixApplyOccurrence(ticket, occurrence);
  await writeTicket(dialect, ticket.ticketId, changes);
  return { ...ticket, ...changes };
}

function insertHistory(
  dialect: QuickTixSqlDialect,
  entries: QuickTixTicketHistoryEntry[],
): Promise<void> {
  return quickTixInsertRows(dialect, QUICKTIX_HISTORY_DEFINITION, entries);
}

/** Repeats the transaction when MySQL cancels it to break a deadlock. */
async function runTransaction<Result>(
  pool: QuickTixMysqlPool,
  action: (connection: QuickTixMysqlExecutor) => Promise<Result>,
): Promise<Result> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await attemptTransaction(pool, action);
    } catch (error) {
      const mayRetry =
        attempt < QUICKTIX_MAX_STORAGE_WRITE_ATTEMPTS &&
        quickTixHasErrorCode(error, DEADLOCK_CODES);
      if (!mayRetry) throw error;
    }
  }
}

async function attemptTransaction<Result>(
  pool: QuickTixMysqlPool,
  action: (connection: QuickTixMysqlExecutor) => Promise<Result>,
): Promise<Result> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await action(connection);
    await connection.commit();
    return result;
  } catch (error) {
    // A broken connection cannot roll back. The first error is the useful one.
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

async function lockTicket(
  dialect: QuickTixSqlDialect,
  column: "ticket_id" | "open_fingerprint",
  value: string,
): Promise<QuickTixTicket | null> {
  const [ticket] = await quickTixSelectRows(
    dialect,
    QUICKTIX_TICKET_DEFINITION,
    (statement) => `WHERE ${column} = ${statement.bind(value)} FOR UPDATE`,
  );
  return ticket ?? null;
}

async function writeTicket(
  dialect: QuickTixSqlDialect,
  ticketId: string,
  changes: QuickTixTicketStoredChanges,
): Promise<void> {
  const statement = new QuickTixSqlStatement(dialect);
  const assignments = statement.bindFields(
    QUICKTIX_TICKET_DEFINITION,
    changes,
    (column, value) => `${column} = ${value}`,
  );
  await statement.run(
    `UPDATE ${QUICKTIX_TABLE_TICKETS} SET ${assignments.join(", ")} WHERE ticket_id = ${statement.bind(ticketId)}`,
  );
}
