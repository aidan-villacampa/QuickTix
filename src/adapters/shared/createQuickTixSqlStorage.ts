import {
  QUICKTIX_TABLE_IDENTITY_LINKS,
  QUICKTIX_TABLE_LOG_EVENTS,
  QUICKTIX_TABLE_TICKETS,
} from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type { QuickTixIdentityLink } from "../../shared/quickTixTypes";
import type {
  QuickTixLogEventQuery,
  QuickTixStorageAdapter,
  QuickTixTicketQuery,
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
  quickTixToColumnName,
} from "./quickTixRecordDefinitions";
import {
  quickTixDetectConflict,
  quickTixInsertRows,
  quickTixSelectRows,
  QuickTixSqlStatement,
  type QuickTixSqlDialect,
  type QuickTixSqlWrites,
} from "./quickTixSqlDialect";

/** The storage behind both the PostgreSQL and the MySQL adapter. */
export function createQuickTixSqlStorage(
  dialect: QuickTixSqlDialect,
  writes: QuickTixSqlWrites,
): QuickTixStorageAdapter {
  return {
    ...createLogEventMethods(dialect),
    ...createTicketMethods(dialect, writes),
    ...quickTixCreateTicketRecordMethods(createRecordAccess(dialect, writes)),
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
    quickTixListLogEvents: (query) => listLogEvents(dialect, query),
    quickTixDeleteLogEventsBefore: (cutoff) =>
      deleteEvents((statement) => `occurred_at < ${statement.bind(cutoff)}`),
    quickTixDeleteLogEventsForScope: (scope) =>
      deleteEvents((statement) =>
        statement.isInScope(scope, "user_id", "anonymous_id"),
      ),
  };
}

function listLogEvents(
  dialect: QuickTixSqlDialect,
  { scope, occurredSince, limit }: QuickTixLogEventQuery,
) {
  return quickTixSelectRows(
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
  );
}

function createTicketMethods(
  dialect: QuickTixSqlDialect,
  writes: QuickTixSqlWrites,
): QuickTixTicketReadMethods & QuickTixTicketWriteMethods {
  return {
    quickTixInsertTicket: (ticket) =>
      quickTixDetectConflict(dialect, async () => {
        await quickTixInsertRows(dialect, QUICKTIX_TICKET_DEFINITION, [ticket]);
        return "written";
      }),
    async quickTixGetTicket(ticketId) {
      const [ticket] = await quickTixSelectRows(
        dialect,
        QUICKTIX_TICKET_DEFINITION,
        (statement) => `WHERE ticket_id = ${statement.bind(ticketId)}`,
      );
      return ticket ?? null;
    },
    quickTixUpdateTicket: writes.updateTicket,
    quickTixRecordTicketOccurrence: writes.recordOccurrence,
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
  { insertWithHistory }: QuickTixSqlWrites,
): QuickTixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      quickTixInsertRows(dialect, definition, records),
    insertWithHistory,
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
    quickTixGetIdentityLink: (anonymousId) => findLink(dialect, anonymousId),
    async quickTixInsertIdentityLink(link) {
      await quickTixInsertRows(
        dialect,
        QUICKTIX_IDENTITY_LINK_DEFINITION,
        [link],
        dialect.skipDuplicates("anonymous_id"),
      );
      const stored = await findLink(dialect, link.anonymousId);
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

async function findLink(
  dialect: QuickTixSqlDialect,
  anonymousId: string,
): Promise<QuickTixIdentityLink | null> {
  const [link] = await quickTixSelectRows(
    dialect,
    QUICKTIX_IDENTITY_LINK_DEFINITION,
    (statement) => `WHERE anonymous_id = ${statement.bind(anonymousId)}`,
  );
  return link ?? null;
}

/** Written into the text because MySQL cannot bind LIMIT in prepared statements. */
function buildLimit(limit: number | null): string {
  return limit === null ? "" : `LIMIT ${Math.trunc(limit)}`;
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
