import {
  QUICKTIX_STORAGE_INSERT_CHUNK_SIZE,
  QUICKTIX_STORAGE_READ_PAGE_SIZE,
  QUICKTIX_TABLE_TICKET_ATTACHMENTS,
  QUICKTIX_TABLE_TICKET_COMMENTS,
} from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type {
  QuickTixIdentityScope,
  QuickTixRecordOutcome,
  QuickTixStorageAdapter,
  QuickTixTicketQuery,
  QuickTixTicketUpdate,
  QuickTixUpdateOutcome,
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
  quickTixReadRecord,
  quickTixSplitIntoChunks,
  quickTixToColumnName,
  quickTixToColumns,
  type QuickTixRecordDefinition,
} from "../shared/quickTixRecordDefinitions";
import type {
  QuickTixSupabaseClient,
  QuickTixSupabaseRequest,
  QuickTixSupabaseResult,
  QuickTixSupabaseTable,
} from "./quickTixSupabaseTypes";

export interface QuickTixSupabaseAdapterConfig {
  /**
   * A server-side client created with the secret (service_role) key. Never
   * create this client in the browser.
   */
  client: QuickTixSupabaseClient;
}

const UNIQUE_VIOLATION_CODES = ["23505"];
const UPDATE_TICKET_FUNCTION = "quicktix_update_ticket";
const RECORD_OCCURRENCE_FUNCTION = "quicktix_record_ticket_occurrence";
const INSERT_FUNCTION_BY_TABLE: Record<string, string> = {
  [QUICKTIX_TABLE_TICKET_COMMENTS]: "quicktix_insert_ticket_comment",
  [QUICKTIX_TABLE_TICKET_ATTACHMENTS]: "quicktix_insert_ticket_attachment",
};

/**
 * Stores QuickTix data through Supabase's REST API. Apply `schema/postgres.sql`
 * and then `schema/supabase.sql` first.
 */
export function createQuickTixSupabaseAdapter({
  client,
}: QuickTixSupabaseAdapterConfig): QuickTixStorageAdapter {
  return {
    ...createLogEventMethods(client),
    ...createTicketReadMethods(client),
    ...createTicketWriteMethods(client),
    ...quickTixCreateTicketRecordMethods(createRecordAccess(client)),
    ...createIdentityMethods(client),
  };
}

function createLogEventMethods(
  client: QuickTixSupabaseClient,
): QuickTixLogEventMethods {
  const { table } = QUICKTIX_LOG_EVENT_DEFINITION;
  const buildFilter = (scope: QuickTixIdentityScope) =>
    buildScopeFilter(scope, "user_id", "anonymous_id");
  return {
    quickTixInsertLogEvents: (events) =>
      insertRecords(client, QUICKTIX_LOG_EVENT_DEFINITION, events),
    quickTixListLogEvents: ({ scope, occurredSince, limit }) =>
      readPages(QUICKTIX_LOG_EVENT_DEFINITION, limit, (from, to) => {
        const query = openTable(client, table).select().or(buildFilter(scope));
        const recent =
          occurredSince === null
            ? query
            : query.gte("occurred_at", occurredSince);
        return recent
          .order("occurred_at", { ascending: false })
          .order("event_id", { ascending: false })
          .range(from, to);
      }),
    async quickTixDeleteLogEventsBefore(cutoff) {
      const { count } = await requireSuccess(
        openTable(client, table)
          .delete({ count: "exact" })
          .lt("occurred_at", cutoff),
      );
      return count ?? 0;
    },
    async quickTixDeleteLogEventsForScope(scope) {
      const { count } = await requireSuccess(
        openTable(client, table)
          .delete({ count: "exact" })
          .or(buildFilter(scope)),
      );
      return count ?? 0;
    },
  };
}

function createTicketReadMethods(
  client: QuickTixSupabaseClient,
): QuickTixTicketReadMethods {
  const definition = QUICKTIX_TICKET_DEFINITION;
  return {
    async quickTixGetTicket(ticketId) {
      const { data } = await requireSuccess(
        openTable(client, definition.table).select().eq("ticket_id", ticketId),
      );
      return readRows(definition, data)[0] ?? null;
    },
    quickTixListTickets: (query) =>
      readPages(definition, query.limit, (from, to) =>
        buildTicketRequest(client, query)
          .order("created_at", { ascending: false })
          .order("ticket_id", { ascending: false })
          .range(from, to),
      ),
  };
}

function createTicketWriteMethods(
  client: QuickTixSupabaseClient,
): QuickTixTicketWriteMethods {
  const definition = QUICKTIX_TICKET_DEFINITION;
  const { table } = definition;
  return {
    quickTixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const row = quickTixToColumns(definition, ticket);
        await requireSuccess(openTable(client, table).insert(row));
        return "written";
      }),
    quickTixUpdateTicket: (update) =>
      detectConflict(() => updateTicket(client, update)),
    async quickTixRecordTicketOccurrence(occurrence) {
      const { data } = await requireSuccess(
        callFunction(client, RECORD_OCCURRENCE_FUNCTION, {
          target_open_fingerprint: occurrence.openFingerprint,
          target_affected_user_id: occurrence.affectedUserId,
          target_occurred_at: occurrence.occurredAt,
        }),
      );
      return readRows(definition, data)[0] ?? null;
    },
    // The schema's foreign keys delete everything attached to the ticket.
    async quickTixDeleteTicket(ticketId) {
      const request = openTable(client, table)
        .delete()
        .eq("ticket_id", ticketId);
      await requireSuccess(request);
    },
  };
}

async function updateTicket(
  client: QuickTixSupabaseClient,
  { ticketId, expected, changes, historyEntries }: QuickTixTicketUpdate,
): Promise<QuickTixUpdateOutcome> {
  const { data } = await requireSuccess(
    callFunction(client, UPDATE_TICKET_FUNCTION, {
      target_ticket_id: ticketId,
      expected_values: quickTixToColumns(QUICKTIX_TICKET_DEFINITION, expected),
      new_values: quickTixToColumns(QUICKTIX_TICKET_DEFINITION, changes),
      history_entries: historyEntries.map((entry) =>
        quickTixToColumns(QUICKTIX_HISTORY_DEFINITION, entry),
      ),
    }),
  );
  return data as QuickTixUpdateOutcome;
}

function createRecordAccess(
  client: QuickTixSupabaseClient,
): QuickTixTicketRecordAccess {
  return {
    insert: (definition, records) => insertRecords(client, definition, records),
    async insertWithHistory(definition, record, historyEntry) {
      const { data } = await requireSuccess(
        callFunction(client, findInsertFunction(definition), {
          new_record: quickTixToColumns(definition, record),
          history_entry: quickTixToColumns(
            QUICKTIX_HISTORY_DEFINITION,
            historyEntry,
          ),
        }),
      );
      return data as QuickTixRecordOutcome;
    },
    listForTicket: (definition, ticketId, orderFields) =>
      readPages(definition, null, (from, to) => {
        const request = openTable(client, definition.table)
          .select()
          .eq("ticket_id", ticketId);
        const ordered = orderFields.reduce(
          (query, field) => query.order(quickTixToColumnName(field)),
          request,
        );
        return ordered.range(from, to);
      }),
  };
}

function findInsertFunction({ table }: { table: string }): string {
  const functionName = INSERT_FUNCTION_BY_TABLE[table];
  if (functionName) return functionName;
  throw new QuickTixError(
    "invalid_configuration",
    `No Supabase function: ${table}`,
  );
}

function createIdentityMethods(
  client: QuickTixSupabaseClient,
): QuickTixIdentityMethods {
  const definition = QUICKTIX_IDENTITY_LINK_DEFINITION;
  const { table } = definition;
  const findLink = async (anonymousId: string) => {
    const { data } = await requireSuccess(
      openTable(client, table).select().eq("anonymous_id", anonymousId),
    );
    return readRows(definition, data)[0] ?? null;
  };
  return {
    quickTixGetIdentityLink: findLink,
    async quickTixInsertIdentityLink(link) {
      await insertRecords(client, definition, [link]);
      const stored = await findLink(link.anonymousId);
      if (stored) return stored;
      throw new QuickTixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async quickTixListLinkedAnonymousIds(userId) {
      const links = await readPages(definition, null, (from, to) =>
        openTable(client, table)
          .select()
          .eq("user_id", userId)
          .order("anonymous_id")
          .range(from, to),
      );
      return links.map((link) => link.anonymousId);
    },
    async quickTixDeleteIdentityLinksForUser(userId) {
      await requireSuccess(
        openTable(client, table).delete().eq("user_id", userId),
      );
    },
  };
}

/** Skips records whose key is already stored. */
async function insertRecords<StoredRecord>(
  client: QuickTixSupabaseClient,
  definition: QuickTixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  const onConflict = definition.keys.map(quickTixToColumnName).join(",");
  const chunks = quickTixSplitIntoChunks(
    records,
    QUICKTIX_STORAGE_INSERT_CHUNK_SIZE,
  );
  for (const chunk of chunks) {
    const rows = chunk.map((record) => quickTixToColumns(definition, record));
    await requireSuccess(
      openTable(client, definition.table).upsert(rows, {
        onConflict,
        ignoreDuplicates: true,
      }),
    );
  }
}

/**
 * Reads until the limit or an empty page. A short page does not mean the end,
 * because every Supabase project caps rows per response at its own setting.
 */
async function readPages<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  limit: number | null,
  requestPage: (
    from: number,
    to: number,
  ) => PromiseLike<QuickTixSupabaseResult>,
): Promise<StoredRecord[]> {
  const records: StoredRecord[] = [];
  const wanted = limit ?? Number.POSITIVE_INFINITY;
  while (records.length < wanted) {
    const pageSize = Math.min(
      wanted - records.length,
      QUICKTIX_STORAGE_READ_PAGE_SIZE,
    );
    const { data } = await requireSuccess(
      requestPage(records.length, records.length + pageSize - 1),
    );
    const page = readRows(definition, data);
    if (page.length === 0) break;
    records.push(...page);
  }
  return records;
}

function openTable(
  client: QuickTixSupabaseClient,
  table: string,
): QuickTixSupabaseTable {
  return client.from(table as never) as QuickTixSupabaseTable;
}

function callFunction(
  client: QuickTixSupabaseClient,
  name: string,
  parameters: object,
): PromiseLike<QuickTixSupabaseResult> {
  const request = client.rpc(name as never, parameters as never);
  return request as PromiseLike<QuickTixSupabaseResult>;
}

async function requireSuccess(
  request: PromiseLike<QuickTixSupabaseResult>,
): Promise<QuickTixSupabaseResult> {
  const result = await request;
  if (!result.error) return result;
  throw new QuickTixError(
    "storage_failure",
    `Supabase request failed: ${result.error.message}`,
    { cause: result.error },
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

function readRows<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  data: unknown,
): StoredRecord[] {
  const rows = (data ?? []) as Record<string, unknown>[];
  return rows.map((row) =>
    quickTixReadRecord(definition, (field) => row[quickTixToColumnName(field)]),
  );
}

/** Quotes a value so that it cannot add conditions to a filter expression. */
function quoteFilterValue(value: string): string {
  return `"${value.replace(/["\\]/g, (character) => `\\${character}`)}"`;
}

function buildScopeFilter(
  { userId, anonymousIds }: QuickTixIdentityScope,
  userColumn: string,
  anonymousColumn: string,
): string {
  const quotedIds = anonymousIds.map(quoteFilterValue).join(",");
  const ownsAsVisitor = `and(${userColumn}.is.null,${anonymousColumn}.in.(${quotedIds}))`;
  if (userId === null) return ownsAsVisitor;
  return `${userColumn}.eq.${quoteFilterValue(userId)},${ownsAsVisitor}`;
}

function buildTicketRequest(
  client: QuickTixSupabaseClient,
  query: QuickTixTicketQuery,
): QuickTixSupabaseRequest {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  let request = openTable(client, QUICKTIX_TICKET_DEFINITION.table).select();
  if (reporterScope) {
    request = request.or(
      buildScopeFilter(
        reporterScope,
        "reporter_user_id",
        "reporter_anonymous_id",
      ),
    );
  }
  if (statuses) request = request.in("status", statuses);
  if (assigneeId !== undefined) request = request.eq("assignee_id", assigneeId);
  if (tag !== undefined) {
    request = request.contains("tags", JSON.stringify([tag]));
  }
  if (affectedUserId !== undefined) {
    const affected = JSON.stringify([affectedUserId]);
    request = request.contains("affected_user_ids", affected);
  }
  if (after) {
    const createdAt = quoteFilterValue(after.createdAt);
    const ticketId = quoteFilterValue(after.ticketId);
    request = request.or(
      `created_at.lt.${createdAt},and(created_at.eq.${createdAt},ticket_id.lt.${ticketId})`,
    );
  }
  return request;
}
