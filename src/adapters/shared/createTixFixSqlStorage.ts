import {
  TIXFIX_TABLE_IDENTITY_LINKS,
  TIXFIX_TABLE_LOG_EVENTS,
  TIXFIX_TABLE_TICKETS,
} from "../../shared/tixFixConstants";
import { TixFixError } from "../../shared/TixFixError";
import type { TixFixTicket } from "../../shared/tixFixTypes";
import type {
  TixFixInsertOutcome,
  TixFixStorageAdapter,
  TixFixTicketOccurrence,
  TixFixTicketQuery,
  TixFixTicketStoredChanges,
  TixFixUpdateOutcome,
} from "../TixFixStorageAdapter";
import {
  tixFixCreateTicketRecordMethods,
  type TixFixIdentityMethods,
  type TixFixLogEventMethods,
  type TixFixTicketReadMethods,
  type TixFixTicketRecordAccess,
  type TixFixTicketWriteMethods,
} from "./tixFixAdapterMethods";
import {
  TIXFIX_IDENTITY_LINK_DEFINITION,
  TIXFIX_LOG_EVENT_DEFINITION,
  TIXFIX_TICKET_DEFINITION,
  tixFixListFields,
  tixFixToColumnName,
} from "./tixFixRecordDefinitions";
import {
  tixFixInsertRows,
  tixFixSelectRows,
  TixFixSqlStatement,
  type TixFixSqlDialect,
} from "./tixFixSqlDialect";

/** The storage behind both the PostgreSQL and the MySQL adapter. */
export function createTixFixSqlStorage(
  dialect: TixFixSqlDialect,
): TixFixStorageAdapter {
  return {
    ...createLogEventMethods(dialect),
    ...createTicketMethods(dialect),
    ...tixFixCreateTicketRecordMethods(createRecordAccess(dialect)),
    ...createIdentityMethods(dialect),
  };
}

function createLogEventMethods(
  dialect: TixFixSqlDialect,
): TixFixLogEventMethods {
  const deleteEvents = async (
    buildCondition: (statement: TixFixSqlStatement) => string,
  ) => {
    const statement = new TixFixSqlStatement(dialect);
    const condition = buildCondition(statement);
    const { affectedRows } = await statement.run(
      `DELETE FROM ${TIXFIX_TABLE_LOG_EVENTS} WHERE ${condition}`,
    );
    return affectedRows;
  };
  return {
    tixFixInsertLogEvents: (events) =>
      tixFixInsertRows(
        dialect,
        TIXFIX_LOG_EVENT_DEFINITION,
        events,
        dialect.skipDuplicates("event_id"),
      ),
    tixFixListLogEvents: ({ scope, occurredSince, limit }) =>
      tixFixSelectRows(dialect, TIXFIX_LOG_EVENT_DEFINITION, (statement) => {
        const conditions = [
          statement.isInScope(scope, "user_id", "anonymous_id"),
        ];
        if (occurredSince !== null) {
          conditions.push(`occurred_at >= ${statement.bind(occurredSince)}`);
        }
        return `WHERE ${conditions.join(" AND ")} ORDER BY occurred_at DESC, event_id DESC ${buildLimit(limit)}`;
      }),
    tixFixDeleteLogEventsBefore: (cutoff) =>
      deleteEvents((statement) => `occurred_at < ${statement.bind(cutoff)}`),
    tixFixDeleteLogEventsForScope: (scope) =>
      deleteEvents((statement) =>
        statement.isInScope(scope, "user_id", "anonymous_id"),
      ),
  };
}

function createTicketMethods(
  dialect: TixFixSqlDialect,
): TixFixTicketReadMethods & TixFixTicketWriteMethods {
  return {
    tixFixInsertTicket: (ticket) =>
      detectConflict(dialect, () =>
        tixFixInsertRows(dialect, TIXFIX_TICKET_DEFINITION, [ticket]),
      ),
    tixFixGetTicket: (ticketId) => findTicket(dialect, "ticket_id", ticketId),
    tixFixUpdateTicket: (ticketId, changes) =>
      updateTicket(dialect, ticketId, changes),
    tixFixRecordTicketOccurrence: (occurrence) =>
      recordOccurrence(dialect, occurrence),
    tixFixListTickets: (query) =>
      tixFixSelectRows(dialect, TIXFIX_TICKET_DEFINITION, (statement) => {
        const conditions = buildTicketConditions(statement, query);
        const where = conditions.length
          ? `WHERE ${conditions.join(" AND ")}`
          : "";
        return `${where} ORDER BY created_at DESC, ticket_id DESC ${buildLimit(query.limit)}`;
      }),
    // The schema's foreign keys delete everything attached to the ticket.
    async tixFixDeleteTicket(ticketId) {
      const statement = new TixFixSqlStatement(dialect);
      await statement.run(
        `DELETE FROM ${TIXFIX_TABLE_TICKETS} WHERE ticket_id = ${statement.bind(ticketId)}`,
      );
    },
  };
}

function createRecordAccess(
  dialect: TixFixSqlDialect,
): TixFixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      tixFixInsertRows(dialect, definition, records),
    listForTicket: (definition, ticketId, orderFields) =>
      tixFixSelectRows(dialect, definition, (statement) => {
        const condition = `ticket_id = ${statement.bind(ticketId)}`;
        const order = orderFields.map(tixFixToColumnName).join(", ");
        return `WHERE ${condition} ORDER BY ${order}`;
      }),
  };
}

function createIdentityMethods(
  dialect: TixFixSqlDialect,
): TixFixIdentityMethods {
  return {
    async tixFixInsertIdentityLink(link) {
      await tixFixInsertRows(
        dialect,
        TIXFIX_IDENTITY_LINK_DEFINITION,
        [link],
        dialect.skipDuplicates("anonymous_id"),
      );
      const [stored] = await tixFixSelectRows(
        dialect,
        TIXFIX_IDENTITY_LINK_DEFINITION,
        (statement) =>
          `WHERE anonymous_id = ${statement.bind(link.anonymousId)}`,
      );
      if (stored) return stored;
      throw new TixFixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async tixFixListLinkedAnonymousIds(userId) {
      const links = await tixFixSelectRows(
        dialect,
        TIXFIX_IDENTITY_LINK_DEFINITION,
        (statement) => `WHERE user_id = ${statement.bind(userId)}`,
      );
      return links.map((link) => link.anonymousId);
    },
    async tixFixDeleteIdentityLinksForUser(userId) {
      const statement = new TixFixSqlStatement(dialect);
      await statement.run(
        `DELETE FROM ${TIXFIX_TABLE_IDENTITY_LINKS} WHERE user_id = ${statement.bind(userId)}`,
      );
    },
  };
}

/** Written into the text because MySQL cannot bind LIMIT in prepared statements. */
function buildLimit(limit: number | null): string {
  return limit === null ? "" : `LIMIT ${Math.trunc(limit)}`;
}

async function detectConflict(
  dialect: TixFixSqlDialect,
  write: () => Promise<unknown>,
): Promise<TixFixInsertOutcome> {
  try {
    await write();
    return "written";
  } catch (error) {
    if (dialect.isUniqueViolation(error)) return "conflict";
    throw error;
  }
}

async function findTicket(
  dialect: TixFixSqlDialect,
  column: "ticket_id" | "open_fingerprint",
  value: string,
): Promise<TixFixTicket | null> {
  const [ticket] = await tixFixSelectRows(
    dialect,
    TIXFIX_TICKET_DEFINITION,
    (statement) => `WHERE ${column} = ${statement.bind(value)}`,
  );
  return ticket ?? null;
}

async function updateTicket(
  dialect: TixFixSqlDialect,
  ticketId: string,
  changes: TixFixTicketStoredChanges,
): Promise<TixFixUpdateOutcome> {
  const statement = new TixFixSqlStatement(dialect);
  const assignments = tixFixListFields(TIXFIX_TICKET_DEFINITION)
    .filter(([field]) => Object.hasOwn(changes, field))
    .map(([field, kind]) => {
      const value = changes[field as keyof TixFixTicketStoredChanges];
      return `${tixFixToColumnName(field)} = ${statement.bindField(value, kind)}`;
    });
  const outcome = await detectConflict(dialect, () =>
    statement.run(
      `UPDATE ${TIXFIX_TABLE_TICKETS} SET ${assignments.join(", ")} WHERE ticket_id = ${statement.bind(ticketId)}`,
    ),
  );
  if (outcome === "conflict") return outcome;
  // MySQL may report zero affected rows when the new values equal the old.
  const ticket = await findTicket(dialect, "ticket_id", ticketId);
  return ticket ? "written" : "missing";
}

async function recordOccurrence(
  dialect: TixFixSqlDialect,
  { openFingerprint, affectedUserId, occurredAt }: TixFixTicketOccurrence,
): Promise<TixFixTicket | null> {
  const statement = new TixFixSqlStatement(dialect);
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
    `UPDATE ${TIXFIX_TABLE_TICKETS} SET ${assignments.join(", ")} WHERE open_fingerprint = ${statement.bind(openFingerprint)}`,
  );
  return findTicket(dialect, "open_fingerprint", openFingerprint);
}

function buildTicketConditions(
  statement: TixFixSqlStatement,
  query: TixFixTicketQuery,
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
