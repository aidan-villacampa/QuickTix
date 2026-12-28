import type { SupabaseClient } from "@supabase/supabase-js";

import {
  TIXFIX_STORAGE_INSERT_CHUNK_SIZE,
  TIXFIX_STORAGE_READ_PAGE_SIZE,
} from "../../shared/tixFixConstants";
import { TixFixError } from "../../shared/TixFixError";
import type {
  TixFixIdentityScope,
  TixFixStorageAdapter,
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
  tixFixToColumnName,
  type TixFixRecordDefinition,
} from "../shared/tixFixRecordDefinitions";

export interface TixFixSupabaseAdapterConfig {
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
const RECORD_OCCURRENCE_FUNCTION = "tixfix_record_ticket_occurrence";

/**
 * Stores TixFix data through Supabase's REST API. Apply `schema/postgres.sql`
 * and then `schema/supabase.sql` first.
 */
export function createTixFixSupabaseAdapter({
  client,
}: TixFixSupabaseAdapterConfig): TixFixStorageAdapter {
  return {
    ...createLogEventMethods(client),
    ...createTicketReadMethods(client),
    ...createTicketWriteMethods(client),
    ...tixFixCreateTicketRecordMethods(createRecordAccess(client)),
    ...createIdentityMethods(client),
  };
}

function createLogEventMethods(client: SupabaseClient): TixFixLogEventMethods {
  const { table } = TIXFIX_LOG_EVENT_DEFINITION;
  const buildFilter = (scope: TixFixIdentityScope) =>
    buildScopeFilter(scope, "user_id", "anonymous_id");
  return {
    tixFixInsertLogEvents: (events) =>
      insertRecords(client, TIXFIX_LOG_EVENT_DEFINITION, events),
    tixFixListLogEvents: ({ scope, occurredSince, limit }) =>
      readPages(TIXFIX_LOG_EVENT_DEFINITION, limit, (from, to) => {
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
    async tixFixDeleteLogEventsBefore(cutoff) {
      const { count } = await requireSuccess(
        client.from(table).delete({ count: "exact" }).lt("occurred_at", cutoff),
      );
      return count ?? 0;
    },
    async tixFixDeleteLogEventsForScope(scope) {
      const { count } = await requireSuccess(
        client.from(table).delete({ count: "exact" }).or(buildFilter(scope)),
      );
      return count ?? 0;
    },
  };
}

function createTicketReadMethods(
  client: SupabaseClient,
): TixFixTicketReadMethods {
  const definition = TIXFIX_TICKET_DEFINITION;
  return {
    async tixFixGetTicket(ticketId) {
      const { data } = await requireSuccess(
        client.from(definition.table).select().eq("ticket_id", ticketId),
      );
      return readRows(definition, data)[0] ?? null;
    },
    tixFixListTickets: (query) =>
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
): TixFixTicketWriteMethods {
  const definition = TIXFIX_TICKET_DEFINITION;
  const { table } = definition;
  return {
    tixFixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const row = toColumns(definition, ticket);
        await requireSuccess(client.from(table).insert(row));
        return "written";
      }),
    tixFixUpdateTicket: (ticketId, changes) =>
      detectConflict(async () => {
        const { count } = await requireSuccess(
          client
            .from(table)
            .update(toColumns(definition, changes), { count: "exact" })
            .eq("ticket_id", ticketId),
        );
        return count ? "written" : "missing";
      }),
    async tixFixRecordTicketOccurrence(occurrence) {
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
    async tixFixDeleteTicket(ticketId) {
      const request = client.from(table).delete().eq("ticket_id", ticketId);
      await requireSuccess(request);
    },
  };
}

function createRecordAccess(client: SupabaseClient): TixFixTicketRecordAccess {
  return {
    insert: (definition, records) => insertRecords(client, definition, records),
    listForTicket: (definition, ticketId, orderFields) =>
      readPages(definition, null, (from, to) => {
        const request = client
          .from(definition.table)
          .select()
          .eq("ticket_id", ticketId);
        const ordered = orderFields.reduce(
          (query, field) => query.order(tixFixToColumnName(field)),
          request,
        );
        return ordered.range(from, to);
      }),
  };
}

function createIdentityMethods(client: SupabaseClient): TixFixIdentityMethods {
  const definition = TIXFIX_IDENTITY_LINK_DEFINITION;
  const { table } = definition;
  return {
    async tixFixInsertIdentityLink(link) {
      await insertRecords(client, definition, [link]);
      const { data } = await requireSuccess(
        client.from(table).select().eq("anonymous_id", link.anonymousId),
      );
      const [stored] = readRows(definition, data);
      if (stored) return stored;
      throw new TixFixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async tixFixListLinkedAnonymousIds(userId) {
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
    async tixFixDeleteIdentityLinksForUser(userId) {
      await requireSuccess(client.from(table).delete().eq("user_id", userId));
    },
  };
}

/** Skips records whose key is already stored. */
async function insertRecords<StoredRecord>(
  client: SupabaseClient,
  definition: TixFixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  const onConflict = definition.keys.map(tixFixToColumnName).join(",");
  const chunks = tixFixSplitIntoChunks(
    records,
    TIXFIX_STORAGE_INSERT_CHUNK_SIZE,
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
  definition: TixFixRecordDefinition<StoredRecord>,
  limit: number | null,
  requestPage: (from: number, to: number) => PromiseLike<SupabaseResult>,
): Promise<StoredRecord[]> {
  const records: StoredRecord[] = [];
  const wanted = limit ?? Number.POSITIVE_INFINITY;
  while (records.length < wanted) {
    const pageSize = Math.min(
      wanted - records.length,
      TIXFIX_STORAGE_READ_PAGE_SIZE,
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
  throw new TixFixError(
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
    if (tixFixHasErrorCode(error, UNIQUE_VIOLATION_CODES)) return "conflict";
    throw error;
  }
}

function toColumns<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  record: Partial<StoredRecord>,
): Record<string, unknown> {
  const entries = tixFixListFields(definition)
    .filter(([field]) => Object.hasOwn(record, field))
    .map(([field]) => [tixFixToColumnName(field), record[field]]);
  return Object.fromEntries(entries) as Record<string, unknown>;
}

function readRows<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  data: unknown,
): StoredRecord[] {
  const rows = (data ?? []) as Record<string, unknown>[];
  return rows.map((row) =>
    tixFixReadRecord(definition, (field) => row[tixFixToColumnName(field)]),
  );
}

/** Quotes a value so that it cannot add conditions to a filter expression. */
function quoteFilterValue(value: string): string {
  return `"${value.replace(/["\\]/g, (character) => `\\${character}`)}"`;
}

function buildScopeFilter(
  { userId, anonymousIds }: TixFixIdentityScope,
  userColumn: string,
  anonymousColumn: string,
): string {
  const quotedIds = anonymousIds.map(quoteFilterValue).join(",");
  const ownsAsVisitor = `and(${userColumn}.is.null,${anonymousColumn}.in.(${quotedIds}))`;
  if (userId === null) return ownsAsVisitor;
  return `${userColumn}.eq.${quoteFilterValue(userId)},${ownsAsVisitor}`;
}

function buildTicketRequest(client: SupabaseClient, query: TixFixTicketQuery) {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  let request = client.from(TIXFIX_TICKET_DEFINITION.table).select();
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
