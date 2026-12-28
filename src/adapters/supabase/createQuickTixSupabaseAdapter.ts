import type { SupabaseClient } from "@supabase/supabase-js";

import {
  QUICKTIX_STORAGE_INSERT_CHUNK_SIZE,
  QUICKTIX_STORAGE_READ_PAGE_SIZE,
} from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type {
  QuickTixIdentityScope,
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
} from "../shared/quickTixAdapterMethods";
import {
  QUICKTIX_IDENTITY_LINK_DEFINITION,
  QUICKTIX_LOG_EVENT_DEFINITION,
  QUICKTIX_TICKET_DEFINITION,
  quickTixHasErrorCode,
  quickTixListFields,
  quickTixReadRecord,
  quickTixSplitIntoChunks,
  quickTixToColumnName,
  type QuickTixRecordDefinition,
} from "../shared/quickTixRecordDefinitions";

export interface QuickTixSupabaseAdapterConfig {
  /**
   * A server-side client created with the secret (service_role) key. Never
   * create this client in the browser.
   */
  client: SupabaseClient;
}

interface SupabaseResult {
  data: unknown;
  error: { message: string; code: string } | null;
  count?: number | null;
}

const UNIQUE_VIOLATION_CODES = ["23505"];
const RECORD_OCCURRENCE_FUNCTION = "quicktix_record_ticket_occurrence";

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
  client: SupabaseClient,
): QuickTixLogEventMethods {
  const { table } = QUICKTIX_LOG_EVENT_DEFINITION;
  const buildFilter = (scope: QuickTixIdentityScope) =>
    buildScopeFilter(scope, "user_id", "anonymous_id");
  return {
    quickTixInsertLogEvents: (events) =>
      insertRecords(client, QUICKTIX_LOG_EVENT_DEFINITION, events),
    quickTixListLogEvents: ({ scope, occurredSince, limit }) =>
      readPages(QUICKTIX_LOG_EVENT_DEFINITION, limit, (from, to) => {
        const query = client.from(table).select().or(buildFilter(scope));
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
        client.from(table).delete({ count: "exact" }).lt("occurred_at", cutoff),
      );
      return count ?? 0;
    },
    async quickTixDeleteLogEventsForScope(scope) {
      const { count } = await requireSuccess(
        client.from(table).delete({ count: "exact" }).or(buildFilter(scope)),
      );
      return count ?? 0;
    },
  };
}

function createTicketReadMethods(
  client: SupabaseClient,
): QuickTixTicketReadMethods {
  const definition = QUICKTIX_TICKET_DEFINITION;
  return {
    async quickTixGetTicket(ticketId) {
      const { data } = await requireSuccess(
        client.from(definition.table).select().eq("ticket_id", ticketId),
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
  client: SupabaseClient,
): QuickTixTicketWriteMethods {
  const definition = QUICKTIX_TICKET_DEFINITION;
  const { table } = definition;
  return {
    quickTixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const row = toColumns(definition, ticket);
        await requireSuccess(client.from(table).insert(row));
        return "written";
      }),
    quickTixUpdateTicket: (ticketId, changes) =>
      detectConflict(async () => {
        const { count } = await requireSuccess(
          client
            .from(table)
            .update(toColumns(definition, changes), { count: "exact" })
            .eq("ticket_id", ticketId),
        );
        return count ? "written" : "missing";
      }),
    async quickTixRecordTicketOccurrence(occurrence) {
      const { data } = await requireSuccess(
        client.rpc(RECORD_OCCURRENCE_FUNCTION, {
          target_open_fingerprint: occurrence.openFingerprint,
          target_affected_user_id: occurrence.affectedUserId,
          target_occurred_at: occurrence.occurredAt,
        }),
      );
      return readRows(definition, data)[0] ?? null;
    },
    // The schema's foreign keys delete everything attached to the ticket.
    async quickTixDeleteTicket(ticketId) {
      const request = client.from(table).delete().eq("ticket_id", ticketId);
      await requireSuccess(request);
    },
  };
}

function createRecordAccess(
  client: SupabaseClient,
): QuickTixTicketRecordAccess {
  return {
    insert: (definition, records) => insertRecords(client, definition, records),
    listForTicket: (definition, ticketId, orderFields) =>
      readPages(definition, null, (from, to) => {
        const request = client
          .from(definition.table)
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

function createIdentityMethods(
  client: SupabaseClient,
): QuickTixIdentityMethods {
  const definition = QUICKTIX_IDENTITY_LINK_DEFINITION;
  const { table } = definition;
  return {
    async quickTixInsertIdentityLink(link) {
      await insertRecords(client, definition, [link]);
      const { data } = await requireSuccess(
        client.from(table).select().eq("anonymous_id", link.anonymousId),
      );
      const [stored] = readRows(definition, data);
      if (stored) return stored;
      throw new QuickTixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async quickTixListLinkedAnonymousIds(userId) {
      const links = await readPages(definition, null, (from, to) =>
        client
          .from(table)
          .select()
          .eq("user_id", userId)
          .order("anonymous_id")
          .range(from, to),
      );
      return links.map((link) => link.anonymousId);
    },
    async quickTixDeleteIdentityLinksForUser(userId) {
      await requireSuccess(client.from(table).delete().eq("user_id", userId));
    },
  };
}

/** Skips records whose key is already stored. */
async function insertRecords<StoredRecord>(
  client: SupabaseClient,
  definition: QuickTixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  const onConflict = definition.keys.map(quickTixToColumnName).join(",");
  const chunks = quickTixSplitIntoChunks(
    records,
    QUICKTIX_STORAGE_INSERT_CHUNK_SIZE,
  );
  for (const chunk of chunks) {
    const rows = chunk.map((record) => toColumns(definition, record));
    await requireSuccess(
      client
        .from(definition.table)
        .upsert(rows, { onConflict, ignoreDuplicates: true }),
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
  requestPage: (from: number, to: number) => PromiseLike<SupabaseResult>,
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

async function requireSuccess(
  request: PromiseLike<SupabaseResult>,
): Promise<SupabaseResult> {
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

function toColumns<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  record: Partial<StoredRecord>,
): Record<string, unknown> {
  const entries = quickTixListFields(definition)
    .filter(([field]) => Object.hasOwn(record, field))
    .map(([field]) => [quickTixToColumnName(field), record[field]]);
  return Object.fromEntries(entries) as Record<string, unknown>;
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
  client: SupabaseClient,
  query: QuickTixTicketQuery,
) {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  let request = client.from(QUICKTIX_TICKET_DEFINITION.table).select();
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
