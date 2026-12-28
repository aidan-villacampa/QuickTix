import type { Collection, Db, Filter, UpdateFilter } from "mongodb";

import { QUICKTIX_MONGODB_DUPLICATE_KEY_CODE } from "../../shared/quickTixConstants";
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
  QUICKTIX_ATTACHMENT_DEFINITION,
  QUICKTIX_COMMENT_DEFINITION,
  QUICKTIX_HISTORY_DEFINITION,
  QUICKTIX_IDENTITY_LINK_DEFINITION,
  QUICKTIX_LOG_EVENT_DEFINITION,
  QUICKTIX_TICKET_DEFINITION,
  QUICKTIX_TRAIL_EVENT_DEFINITION,
  quickTixHasErrorCode,
  quickTixReadRecord,
  quickTixWithNativeDates,
  type QuickTixRecordDefinition,
} from "../shared/quickTixRecordDefinitions";

export interface QuickTixMongodbAdapterConfig {
  /** The host app's existing database handle. QuickTix never closes it. */
  database: Db;
}

interface StoredDocument {
  _id: string;
  [field: string]: unknown;
}

type StoredFilter = Filter<StoredDocument>;

const DUPLICATE_KEY_CODES = [QUICKTIX_MONGODB_DUPLICATE_KEY_CODE];

const TICKET_RECORD_DEFINITIONS = [
  QUICKTIX_TRAIL_EVENT_DEFINITION,
  QUICKTIX_COMMENT_DEFINITION,
  QUICKTIX_ATTACHMENT_DEFINITION,
  QUICKTIX_HISTORY_DEFINITION,
];

/**
 * Stores QuickTix data in MongoDB 5 and later. Run `quickTixCreateMongodbIndexes`
 * once first: grouping duplicate errors depends on its unique index.
 */
export function createQuickTixMongodbAdapter({
  database,
}: QuickTixMongodbAdapterConfig): QuickTixStorageAdapter {
  return {
    ...createLogEventMethods(database),
    ...createTicketReadMethods(database),
    ...createTicketWriteMethods(database),
    ...quickTixCreateTicketRecordMethods(createRecordAccess(database)),
    ...createIdentityMethods(database),
  };
}

/** Creates every index QuickTix needs. Safe to run on each deployment. */
export async function quickTixCreateMongodbIndexes(
  database: Db,
): Promise<void> {
  const collectionFor = (definition: { table: string }) =>
    database.collection(definition.table);
  await collectionFor(QUICKTIX_LOG_EVENT_DEFINITION).createIndexes([
    { key: { userId: 1, occurredAt: -1 } },
    { key: { anonymousId: 1, occurredAt: -1 } },
    { key: { occurredAt: 1 } },
  ]);
  await collectionFor(QUICKTIX_TICKET_DEFINITION).createIndexes([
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
  await collectionFor(QUICKTIX_IDENTITY_LINK_DEFINITION).createIndex({
    userId: 1,
  });
}

function createLogEventMethods(database: Db): QuickTixLogEventMethods {
  const collection = openCollection(database, QUICKTIX_LOG_EVENT_DEFINITION);
  const deleteWhere = async (filter: StoredFilter) => {
    const { deletedCount } = await collection.deleteMany(filter);
    return deletedCount;
  };
  const buildFilter = (scope: QuickTixIdentityScope) =>
    buildScopeFilter(scope, "userId", "anonymousId");
  return {
    quickTixInsertLogEvents: (events) =>
      insertNewRecords(database, QUICKTIX_LOG_EVENT_DEFINITION, events),
    async quickTixListLogEvents({ scope, occurredSince, limit }) {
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
      return readDocuments(QUICKTIX_LOG_EVENT_DEFINITION, documents);
    },
    quickTixDeleteLogEventsBefore: (cutoff) =>
      deleteWhere({ occurredAt: { $lt: new Date(cutoff) } }),
    quickTixDeleteLogEventsForScope: (scope) => deleteWhere(buildFilter(scope)),
  };
}

function createTicketReadMethods(database: Db): QuickTixTicketReadMethods {
  const definition = QUICKTIX_TICKET_DEFINITION;
  const collection = openCollection(database, definition);
  return {
    async quickTixGetTicket(ticketId) {
      const document = await collection.findOne({ _id: ticketId });
      return document && readDocument(definition, document);
    },
    async quickTixListTickets(query) {
      const documents = await collection
        .find(buildTicketFilter(query))
        .sort({ createdAt: -1, ticketId: -1 })
        .limit(query.limit)
        .toArray();
      return readDocuments(definition, documents);
    },
  };
}

function createTicketWriteMethods(database: Db): QuickTixTicketWriteMethods {
  const definition = QUICKTIX_TICKET_DEFINITION;
  const collection = openCollection(database, definition);
  return {
    quickTixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const document = quickTixWithNativeDates(definition, ticket);
        await collection.insertOne({ ...document, _id: ticket.ticketId });
        return "written";
      }),
    quickTixUpdateTicket: (ticketId, changes) =>
      detectConflict(async () => {
        const { matchedCount } = await collection.updateOne(
          { _id: ticketId },
          { $set: quickTixWithNativeDates(definition, changes) },
        );
        return matchedCount > 0 ? "written" : "missing";
      }),
    async quickTixRecordTicketOccurrence(occurrence) {
      const document = await collection.findOneAndUpdate(
        { openFingerprint: occurrence.openFingerprint },
        buildOccurrenceUpdate(occurrence),
        { returnDocument: "after" },
      );
      return document && readDocument(definition, document);
    },
    async quickTixDeleteTicket(ticketId) {
      // The ticket goes last, so an interrupted deletion can be repeated.
      for (const attached of TICKET_RECORD_DEFINITIONS) {
        await openCollection(database, attached).deleteMany({ ticketId });
      }
      await collection.deleteOne({ _id: ticketId });
    },
  };
}

function createRecordAccess(database: Db): QuickTixTicketRecordAccess {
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

function createIdentityMethods(database: Db): QuickTixIdentityMethods {
  const definition = QUICKTIX_IDENTITY_LINK_DEFINITION;
  const collection = openCollection(database, definition);
  return {
    async quickTixInsertIdentityLink(link) {
      await insertNewRecords(database, definition, [link]);
      const stored = await collection.findOne({ _id: link.anonymousId });
      if (stored) return readDocument(definition, stored);
      throw new QuickTixError(
        "storage_failure",
        "The identity link was not stored",
      );
    },
    async quickTixListLinkedAnonymousIds(userId) {
      const documents = await collection.find({ userId }).toArray();
      return documents.map((document) => document._id);
    },
    async quickTixDeleteIdentityLinksForUser(userId) {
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
  definition: QuickTixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  if (records.length === 0) return;
  const documents = records.map((record) => {
    const document = quickTixWithNativeDates(definition, record);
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
  if (!quickTixHasErrorCode(error, DUPLICATE_KEY_CODES)) return false;
  const { writeErrors = [] } = error as { writeErrors?: unknown };
  return [writeErrors]
    .flat()
    .every((writeError) =>
      quickTixHasErrorCode(writeError, DUPLICATE_KEY_CODES),
    );
}

async function detectConflict<Outcome extends string>(
  write: () => Promise<Outcome>,
): Promise<Outcome | "conflict"> {
  try {
    return await write();
  } catch (error) {
    if (quickTixHasErrorCode(error, DUPLICATE_KEY_CODES)) return "conflict";
    throw error;
  }
}

function readDocument<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  document: Record<string, unknown>,
): StoredRecord {
  return quickTixReadRecord(definition, (field) => document[field]);
}

function readDocuments<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  documents: Record<string, unknown>[],
): StoredRecord[] {
  return documents.map((document) => readDocument(definition, document));
}

function buildScopeFilter(
  { userId, anonymousIds }: QuickTixIdentityScope,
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
}: QuickTixTicketOccurrence): UpdateFilter<StoredDocument> {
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

function buildTicketFilter(query: QuickTixTicketQuery): StoredFilter {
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
