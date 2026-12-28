import type { Collection, Db, Filter, UpdateFilter } from "mongodb";

import { TIXFIX_MONGODB_DUPLICATE_KEY_CODE } from "../../shared/tixFixConstants";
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
  TIXFIX_ATTACHMENT_DEFINITION,
  TIXFIX_COMMENT_DEFINITION,
  TIXFIX_HISTORY_DEFINITION,
  TIXFIX_IDENTITY_LINK_DEFINITION,
  TIXFIX_LOG_EVENT_DEFINITION,
  TIXFIX_TICKET_DEFINITION,
  TIXFIX_TRAIL_EVENT_DEFINITION,
  tixFixHasErrorCode,
  tixFixReadRecord,
  tixFixWithNativeDates,
  type TixFixRecordDefinition,
} from "../shared/tixFixRecordDefinitions";

export interface TixFixMongodbAdapterConfig {
  /** The host app's existing database handle. TixFix never closes it. */
  database: Db;
}

interface StoredDocument {
  _id: string;
  [field: string]: unknown;
}

type StoredFilter = Filter<StoredDocument>;

const DUPLICATE_KEY_CODES = [TIXFIX_MONGODB_DUPLICATE_KEY_CODE];

const TICKET_RECORD_DEFINITIONS = [
  TIXFIX_TRAIL_EVENT_DEFINITION,
  TIXFIX_COMMENT_DEFINITION,
  TIXFIX_ATTACHMENT_DEFINITION,
  TIXFIX_HISTORY_DEFINITION,
];

/**
 * Stores TixFix data in MongoDB 5 and later. Run `tixFixCreateMongodbIndexes`
 * once first: grouping duplicate errors depends on its unique index.
 */
export function createTixFixMongodbAdapter({
  database,
}: TixFixMongodbAdapterConfig): TixFixStorageAdapter {
  return {
    ...createLogEventMethods(database),
    ...createTicketReadMethods(database),
    ...createTicketWriteMethods(database),
    ...tixFixCreateTicketRecordMethods(createRecordAccess(database)),
    ...createIdentityMethods(database),
  };
}

/** Creates every index TixFix needs. Safe to run on each deployment. */
export async function tixFixCreateMongodbIndexes(database: Db): Promise<void> {
  const collectionFor = (definition: { table: string }) =>
    database.collection(definition.table);
  await collectionFor(TIXFIX_LOG_EVENT_DEFINITION).createIndexes([
    { key: { userId: 1, occurredAt: -1 } },
    { key: { anonymousId: 1, occurredAt: -1 } },
    { key: { occurredAt: 1 } },
  ]);
  await collectionFor(TIXFIX_TICKET_DEFINITION).createIndexes([
    {
      key: { openFingerprint: 1 },
      unique: true,
      // Tickets without an open fingerprint must not conflict on `null`.
      partialFilterExpression: { openFingerprint: { $type: "string" } },
    },
    { key: { createdAt: -1, ticketId: -1 } },
    { key: { reporterUserId: 1 } },
    { key: { reporterAnonymousId: 1 } },
    { key: { assigneeId: 1 } },
    { key: { tags: 1 } },
    { key: { affectedUserIds: 1 } },
  ]);
  for (const definition of TICKET_RECORD_DEFINITIONS) {
    await collectionFor(definition).createIndex({ ticketId: 1 });
  }
  await collectionFor(TIXFIX_IDENTITY_LINK_DEFINITION).createIndex({
    userId: 1,
  });
}

function createLogEventMethods(database: Db): TixFixLogEventMethods {
  const collection = openCollection(database, TIXFIX_LOG_EVENT_DEFINITION);
  const deleteWhere = async (filter: StoredFilter) => {
    const { deletedCount } = await collection.deleteMany(filter);
    return deletedCount;
  };
  const buildFilter = (scope: TixFixIdentityScope) =>
    buildScopeFilter(scope, "userId", "anonymousId");
  return {
    tixFixInsertLogEvents: (events) =>
      insertNewRecords(database, TIXFIX_LOG_EVENT_DEFINITION, events),
    async tixFixListLogEvents({ scope, occurredSince, limit }) {
      const documents = await collection
        .find({
          ...buildFilter(scope),
          ...(occurredSince !== null && {
            occurredAt: { $gte: new Date(occurredSince) },
          }),
        })
        .sort({ occurredAt: -1, eventId: -1 })
        // MongoDB reads a limit of zero as "no limit".
        .limit(limit ?? 0)
        .toArray();
      return readDocuments(TIXFIX_LOG_EVENT_DEFINITION, documents);
    },
    tixFixDeleteLogEventsBefore: (cutoff) =>
      deleteWhere({ occurredAt: { $lt: new Date(cutoff) } }),
    tixFixDeleteLogEventsForScope: (scope) => deleteWhere(buildFilter(scope)),
  };
}

function createTicketReadMethods(database: Db): TixFixTicketReadMethods {
  const definition = TIXFIX_TICKET_DEFINITION;
  const collection = openCollection(database, definition);
  return {
    async tixFixGetTicket(ticketId) {
      const document = await collection.findOne({ _id: ticketId });
      return document && readDocument(definition, document);
    },
    async tixFixListTickets(query) {
      const documents = await collection
        .find(buildTicketFilter(query))
        .sort({ createdAt: -1, ticketId: -1 })
        .limit(query.limit)
        .toArray();
      return readDocuments(definition, documents);
    },
  };
}

function createTicketWriteMethods(database: Db): TixFixTicketWriteMethods {
  const definition = TIXFIX_TICKET_DEFINITION;
  const collection = openCollection(database, definition);
  return {
    tixFixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const document = tixFixWithNativeDates(definition, ticket);
        await collection.insertOne({ ...document, _id: ticket.ticketId });
        return "written";
      }),
    tixFixUpdateTicket: (ticketId, changes) =>
      detectConflict(async () => {
        const { matchedCount } = await collection.updateOne(
          { _id: ticketId },
          { $set: tixFixWithNativeDates(definition, changes) },
        );
        return matchedCount > 0 ? "written" : "missing";
      }),
    async tixFixRecordTicketOccurrence(occurrence) {
      const document = await collection.findOneAndUpdate(
        { openFingerprint: occurrence.openFingerprint },
        buildOccurrenceUpdate(occurrence),
        { returnDocument: "after" },
      );
      return document && readDocument(definition, document);
    },
    async tixFixDeleteTicket(ticketId) {
      // The ticket goes last, so an interrupted deletion can be repeated.
      for (const attached of TICKET_RECORD_DEFINITIONS) {
        await openCollection(database, attached).deleteMany({ ticketId });
      }
      await collection.deleteOne({ _id: ticketId });
    },
  };
}

function createRecordAccess(database: Db): TixFixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      insertNewRecords(database, definition, records),
    async listForTicket(definition, ticketId, orderFields) {
      const documents = await openCollection(database, definition)
        .find({ ticketId })
        .sort(orderFields.map((field): [string, 1] => [field, 1]))
        .toArray();
      return readDocuments(definition, documents);
    },
  };
}

function createIdentityMethods(database: Db): TixFixIdentityMethods {
  const definition = TIXFIX_IDENTITY_LINK_DEFINITION;
  const collection = openCollection(database, definition);
  return {
    async tixFixInsertIdentityLink(link) {
      await insertNewRecords(database, definition, [link]);
      const stored = await collection.findOne({ _id: link.anonymousId });
      if (stored) return readDocument(definition, stored);
      throw new TixFixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async tixFixListLinkedAnonymousIds(userId) {
      const documents = await collection.find({ userId }).toArray();
      return documents.map((document) => document._id);
    },
    async tixFixDeleteIdentityLinksForUser(userId) {
      await collection.deleteMany({ userId });
    },
  };
}

function openCollection(
  database: Db,
  { table }: { table: string },
): Collection<StoredDocument> {
  return database.collection<StoredDocument>(table);
}

/** Inserts what is missing and leaves already stored records untouched. */
async function insertNewRecords<StoredRecord>(
  database: Db,
  definition: TixFixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  if (records.length === 0) return;
  const documents = records.map((record) => {
    const document = tixFixWithNativeDates(definition, record);
    const _id = definition.keys.map((key) => String(document[key])).join(":");
    return { ...document, _id };
  });
  try {
    await openCollection(database, definition).insertMany(documents, {
      ordered: false,
    });
  } catch (error) {
    if (!hasOnlyDuplicateKeys(error)) throw error;
  }
}

/** An unordered insert reports every failure, not only the first. */
function hasOnlyDuplicateKeys(error: unknown): boolean {
  if (!tixFixHasErrorCode(error, DUPLICATE_KEY_CODES)) return false;
  const { writeErrors = [] } = error as { writeErrors?: unknown };
  return [writeErrors]
    .flat()
    .every((writeError) => tixFixHasErrorCode(writeError, DUPLICATE_KEY_CODES));
}

async function detectConflict<Outcome extends string>(
  write: () => Promise<Outcome>,
): Promise<Outcome | "conflict"> {
  try {
    return await write();
  } catch (error) {
    if (tixFixHasErrorCode(error, DUPLICATE_KEY_CODES)) return "conflict";
    throw error;
  }
}

function readDocument<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  document: Record<string, unknown>,
): StoredRecord {
  return tixFixReadRecord(definition, (field) => document[field]);
}

function readDocuments<StoredRecord>(
  definition: TixFixRecordDefinition<StoredRecord>,
  documents: Record<string, unknown>[],
): StoredRecord[] {
  return documents.map((document) => readDocument(definition, document));
}

function buildScopeFilter(
  { userId, anonymousIds }: TixFixIdentityScope,
  userField: string,
  anonymousField: string,
): StoredFilter {
  const ownsAsVisitor = {
    [userField]: null,
    [anonymousField]: { $in: anonymousIds },
  };
  if (userId === null) return ownsAsVisitor;
  return { $or: [{ [userField]: userId }, ownsAsVisitor] };
}

function buildOccurrenceUpdate({
  affectedUserId,
  occurredAt,
}: TixFixTicketOccurrence): UpdateFilter<StoredDocument> {
  const time = new Date(occurredAt);
  // The driver's types reject `$inc` and `$addToSet` on untyped documents.
  const update: Record<string, unknown> = {
    $inc: { occurrenceCount: 1 },
    $set: { lastOccurredAt: time, updatedAt: time },
    ...(affectedUserId !== null && {
      $addToSet: { affectedUserIds: affectedUserId },
    }),
  };
  return update;
}

function buildTicketFilter(query: TixFixTicketQuery): StoredFilter {
  const { reporterScope, statuses, assigneeId, tag, affectedUserId, after } =
    query;
  const conditions: (StoredFilter | false | undefined)[] = [
    reporterScope &&
      buildScopeFilter(reporterScope, "reporterUserId", "reporterAnonymousId"),
    statuses && { status: { $in: statuses } },
    assigneeId !== undefined && { assigneeId },
    tag !== undefined && { tags: tag },
    affectedUserId !== undefined && { affectedUserIds: affectedUserId },
    after && {
      $or: [
        { createdAt: { $lt: new Date(after.createdAt) } },
        {
          createdAt: new Date(after.createdAt),
          ticketId: { $lt: after.ticketId },
        },
      ],
    },
  ];
  const active = conditions.filter((condition) => Boolean(condition));
  return active.length > 0 ? { $and: active as StoredFilter[] } : {};
}
