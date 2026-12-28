import {
  QUICKTIX_TABLE_IDENTITY_LINKS,
  QUICKTIX_TABLE_LOG_EVENTS,
  QUICKTIX_TABLE_TICKETS,
} from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type { QuickTixTicket } from "../../shared/quickTixTypes";
import type {
  QuickTixInsertOutcome,
  QuickTixStorageAdapter,
  QuickTixTicketOccurrence,
  QuickTixTicketQuery,
  QuickTixTicketStoredChanges,
  QuickTixUpdateOutcome,
} from "../QuickTixStorageAdapter";
import {
  quickTixCreateTicketRecordMethods,
  type QuickTixIdentityMethods,
  type QuickTixLogEventMethods,
  type QuickTixTicketReadMethods,
  type QuickTixTicketRecordAccess,
  type QuickTixTicketWriteMethods,
} from "./quickTixAdapterMethods";
import {
  QUICKTIX_IDENTITY_LINK_DEFINITION,
  QUICKTIX_LOG_EVENT_DEFINITION,
  QUICKTIX_TICKET_DEFINITION,
  quickTixListFields,
  quickTixToColumnName,
} from "./quickTixRecordDefinitions";
import {
  quickTixInsertRows,
  quickTixSelectRows,
  QuickTixSqlStatement,
  type QuickTixSqlDialect,
} from "./quickTixSqlDialect";

/** The storage behind both the PostgreSQL and the MySQL adapter. */
export function createQuickTixSqlStorage(
  dialect: QuickTixSqlDialect,
): QuickTixStorageAdapter {
  return {
    ...createLogEventMethods(dialect),
    ...createTicketMethods(dialect),
    ...quickTixCreateTicketRecordMethods(createRecordAccess(dialect)),
    ...createIdentityMethods(dialect),
  };
}

function createLogEventMethods(
  dialect: QuickTixSqlDialect,
): QuickTixLogEventMethods {
  const deleteEvents = async (
    buildCondition: (statement: QuickTixSqlStatement) => string,
  ) => {
    const statement = new QuickTixSqlStatement(dialect);
    const condition = buildCondition(statement);
    const { affectedRows } = await statement.run(
      `DELETE FROM ${QUICKTIX_TABLE_LOG_EVENTS} WHERE ${condition}`,
    );
    return affectedRows;
  };
  return {
    quickTixInsertLogEvents: (events) =>
      quickTixInsertRows(
        dialect,
        QUICKTIX_LOG_EVENT_DEFINITION,
        events,
        dialect.skipDuplicates("event_id"),
      ),
    quickTixListLogEvents: ({ scope, occurredSince, limit }) =>
      quickTixSelectRows(
        dialect,
        QUICKTIX_LOG_EVENT_DEFINITION,
        (statement) => {
          const conditions = [
            statement.isInScope(scope, "user_id", "anonymous_id"),
          ];
          if (occurredSince !== null) {
            conditions.push(`occurred_at >= ${statement.bind(occurredSince)}`);
          }
          return `WHERE ${conditions.join(" AND ")} ORDER BY occurred_at DESC, event_id DESC ${buildLimit(limit)}`;
        },
      ),
    quickTixDeleteLogEventsBefore: (cutoff) =>
      deleteEvents((statement) => `occurred_at < ${statement.bind(cutoff)}`),
    quickTixDeleteLogEventsForScope: (scope) =>
      deleteEvents((statement) =>
        statement.isInScope(scope, "user_id", "anonymous_id"),
      ),
  };
}

function createTicketMethods(
  dialect: QuickTixSqlDialect,
): QuickTixTicketReadMethods & QuickTixTicketWriteMethods {
  return {
    quickTixInsertTicket: (ticket) =>
      detectConflict(dialect, () =>
        quickTixInsertRows(dialect, QUICKTIX_TICKET_DEFINITION, [ticket]),
      ),
    quickTixGetTicket: (ticketId) => findTicket(dialect, "ticket_id", ticketId),
    quickTixUpdateTicket: (ticketId, changes) =>
      updateTicket(dialect, ticketId, changes),
    quickTixRecordTicketOccurrence: (occurrence) =>
      recordOccurrence(dialect, occurrence),
    quickTixListTickets: (query) =>
      quickTixSelectRows(dialect, QUICKTIX_TICKET_DEFINITION, (statement) => {
        const conditions = buildTicketConditions(statement, query);
        const where = conditions.length
          ? `WHERE ${conditions.join(" AND ")}`
          : "";
        return `${where} ORDER BY created_at DESC, ticket_id DESC ${buildLimit(query.limit)}`;
      }),
    // The schema's foreign keys delete everything attached to the ticket.
    async quickTixDeleteTicket(ticketId) {
      const statement = new QuickTixSqlStatement(dialect);
      await statement.run(
        `DELETE FROM ${QUICKTIX_TABLE_TICKETS} WHERE ticket_id = ${statement.bind(ticketId)}`,
      );
    },
  };
}

function createRecordAccess(
  dialect: QuickTixSqlDialect,
): QuickTixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      quickTixInsertRows(dialect, definition, records),
    listForTicket: (definition, ticketId, orderFields) =>
      quickTixSelectRows(dialect, definition, (statement) => {
        const condition = `ticket_id = ${statement.bind(ticketId)}`;
        const order = orderFields.map(quickTixToColumnName).join(", ");
        return `WHERE ${condition} ORDER BY ${order}`;
      }),
  };
}

function createIdentityMethods(
  dialect: QuickTixSqlDialect,
): QuickTixIdentityMethods {
  return {
    async quickTixInsertIdentityLink(link) {
      await quickTixInsertRows(
        dialect,
        QUICKTIX_IDENTITY_LINK_DEFINITION,
        [link],
        dialect.skipDuplicates("anonymous_id"),
      );
      const [stored] = await quickTixSelectRows(
        dialect,
        QUICKTIX_IDENTITY_LINK_DEFINITION,
        (statement) =>
          `WHERE anonymous_id = ${statement.bind(link.anonymousId)}`,
      );
      if (stored) return stored;
      throw new QuickTixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async quickTixListLinkedAnonymousIds(userId) {
      const links = await quickTixSelectRows(
        dialect,
        QUICKTIX_IDENTITY_LINK_DEFINITION,
        (statement) => `WHERE user_id = ${statement.bind(userId)}`,
      );
      return links.map((link) => link.anonymousId);
    },
    async quickTixDeleteIdentityLinksForUser(userId) {
      const statement = new QuickTixSqlStatement(dialect);
      await statement.run(
        `DELETE FROM ${QUICKTIX_TABLE_IDENTITY_LINKS} WHERE user_id = ${statement.bind(userId)}`,
      );
    },
  };
}

/** Written into the text because MySQL cannot bind LIMIT in prepared statements. */
function buildLimit(limit: number | null): string {
  return limit === null ? "" : `LIMIT ${Math.trunc(limit)}`;
}

async function detectConflict(
  dialect: QuickTixSqlDialect,
  write: () => Promise<unknown>,
): Promise<QuickTixInsertOutcome> {
  try {
    await write();
    return "written";
  } catch (error) {
    if (dialect.isUniqueViolation(error)) return "conflict";
    throw error;
  }
}

async function findTicket(
  dialect: QuickTixSqlDialect,
  column: "ticket_id" | "open_fingerprint",
  value: string,
): Promise<QuickTixTicket | null> {
  const [ticket] = await quickTixSelectRows(
    dialect,
    QUICKTIX_TICKET_DEFINITION,
    (statement) => `WHERE ${column} = ${statement.bind(value)}`,
  );
  return ticket ?? null;
}

async function updateTicket(
  dialect: QuickTixSqlDialect,
  ticketId: string,
  changes: QuickTixTicketStoredChanges,
): Promise<QuickTixUpdateOutcome> {
  const statement = new QuickTixSqlStatement(dialect);
  const assignments = quickTixListFields(QUICKTIX_TICKET_DEFINITION)
    .filter(([field]) => Object.hasOwn(changes, field))
    .map(([field, kind]) => {
      const value = changes[field as keyof QuickTixTicketStoredChanges];
      return `${quickTixToColumnName(field)} = ${statement.bindField(value, kind)}`;
    });
  const outcome = await detectConflict(dialect, () =>
    statement.run(
      `UPDATE ${QUICKTIX_TABLE_TICKETS} SET ${assignments.join(", ")} WHERE ticket_id = ${statement.bind(ticketId)}`,
    ),
  );
  if (outcome === "conflict") return outcome;
  // MySQL may report zero affected rows when the new values equal the old.
  const ticket = await findTicket(dialect, "ticket_id", ticketId);
  return ticket ? "written" : "missing";
}

async function recordOccurrence(
  dialect: QuickTixSqlDialect,
  { openFingerprint, affectedUserId, occurredAt }: QuickTixTicketOccurrence,
): Promise<QuickTixTicket | null> {
  const statement = new QuickTixSqlStatement(dialect);
  const assignments = [
    "occurrence_count = occurrence_count + 1",
    `last_occurred_at = ${statement.bind(occurredAt)}`,
    `updated_at = ${statement.bind(occurredAt)}`,
  ];
  if (affectedUserId !== null) {
    const column = "affected_user_ids";
    const isListed = dialect.listContains(
      column,
      statement.bind(affectedUserId),
    );
    const extended = dialect.listAppend(column, statement.bind(affectedUserId));
    assignments.push(
      `${column} = CASE WHEN ${isListed} THEN ${column} ELSE ${extended} END`,
    );
  }
  await statement.run(
    `UPDATE ${QUICKTIX_TABLE_TICKETS} SET ${assignments.join(", ")} WHERE open_fingerprint = ${statement.bind(openFingerprint)}`,
  );
  return findTicket(dialect, "open_fingerprint", openFingerprint);
}

function buildTicketConditions(
  statement: QuickTixSqlStatement,
  query: QuickTixTicketQuery,
): string[] {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  const { dialect } = statement;
  // Evaluated in order, because MySQL placeholders are matched by position.
  const conditions = [
    reporterScope &&
      statement.isInScope(
        reporterScope,
        "reporter_user_id",
        "reporter_anonymous_id",
      ),
    statuses && statement.isIn("status", statuses),
    assigneeId !== undefined && `assignee_id = ${statement.bind(assigneeId)}`,
    tag !== undefined && dialect.listContains("tags", statement.bind(tag)),
    affectedUserId !== undefined &&
      dialect.listContains("affected_user_ids", statement.bind(affectedUserId)),
    after &&
      `(created_at < ${statement.bind(after.createdAt)} OR (created_at = ${statement.bind(after.createdAt)} AND ticket_id < ${statement.bind(after.ticketId)}))`,
  ];
  return conditions.filter((condition) => typeof condition === "string");
}
