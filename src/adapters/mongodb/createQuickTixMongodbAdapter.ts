import { QUICKTIX_MONGODB_DUPLICATE_KEY_CODE } from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import type {
  QuickTixIdentityScope,
  QuickTixStorageAdapter,
  QuickTixTicketOccurrence,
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
import type {
  QuickTixMongodbCollection,
  QuickTixMongodbCursor,
  QuickTixMongodbDatabase,
} from "./quickTixMongodbTypes";

export interface QuickTixMongodbAdapterConfig {
  /** The host app's existing database handle. QuickTix never closes it. */
  database: QuickTixMongodbDatabase;
}

interface StoredDocument {
  _id: string;
  [field: string]: unknown;
}

/** The host app's collections, with the documents QuickTix keeps in them. */
interface StoredCollection extends QuickTixMongodbCollection {
  find(filter: StoredFilter): StoredCursor;
  findOne(filter: StoredFilter): Promise<StoredDocument | null>;
  findOneAndUpdate(
    ...parameters: Parameters<QuickTixMongodbCollection["findOneAndUpdate"]>
  ): Promise<StoredDocument | null>;
}

interface StoredCursor extends QuickTixMongodbCursor {
  sort(order: [string, 1 | -1][]): StoredCursor;
  limit(count: number): StoredCursor;
  toArray(): Promise<StoredDocument[]>;
}

type StoredFilter = Record<string, unknown>;

/** A comment, attachment or history entry on its way to its own collection. */
interface PendingRecord {
  key: string;
  table: string;
  document: StoredDocument;
}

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
  database: QuickTixMongodbDatabase,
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

function createLogEventMethods(
  database: QuickTixMongodbDatabase,
): QuickTixLogEventMethods {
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
        .sort([
          ["occurredAt", -1],
          ["eventId", -1],
        ])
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

function createTicketReadMethods(
  database: QuickTixMongodbDatabase,
): QuickTixTicketReadMethods {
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
        .sort([
          ["createdAt", -1],
          ["ticketId", -1],
        ])
        .limit(query.limit)
        .toArray();
      return readDocuments(definition, documents);
    },
  };
}

function createTicketWriteMethods(
  database: QuickTixMongodbDatabase,
): QuickTixTicketWriteMethods {
  const definition = QUICKTIX_TICKET_DEFINITION;
  const collection = openCollection(database, definition);
  return {
    quickTixInsertTicket: (ticket) =>
      detectConflict(async () => {
        const document = quickTixWithNativeDates(definition, ticket);
        await collection.insertOne({ ...document, _id: ticket.ticketId });
        return "written";
      }),
    quickTixUpdateTicket: (update) =>
      detectConflict(() => updateTicket(database, update)),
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

async function updateTicket(
  database: QuickTixMongodbDatabase,
  { ticketId, expected, changes, historyEntries }: QuickTixTicketUpdate,
): Promise<QuickTixUpdateOutcome> {
  const definition = QUICKTIX_TICKET_DEFINITION;
  const wasWritten = await writeWithRecords(
    database,
    { _id: ticketId, ...quickTixWithNativeDates(definition, expected) },
    historyEntries.map((entry) =>
      toPendingRecord(QUICKTIX_HISTORY_DEFINITION, entry),
    ),
    { $set: quickTixWithNativeDates(definition, changes) },
  );
  if (wasWritten) return "written";
  return (await hasTicket(database, ticketId)) ? "stale" : "missing";
}

function createRecordAccess(
  database: QuickTixMongodbDatabase,
): QuickTixTicketRecordAccess {
  return {
    insert: (definition, records) =>
      insertNewRecords(database, definition, records),
    async insertWithHistory(definition, record, historyEntry) {
      const { ticketId } = record;
      const pending = toPendingRecord(definition, record);
      const { key, document } = pending;
      const stored = await openCollection(database, definition).findOne({
        _id: document._id,
      });
      if (stored) return "duplicate";
      const wasWritten = await writeWithRecords(
        database,
        { _id: ticketId, "pendingRecords.key": { $ne: key } },
        [pending, toPendingRecord(QUICKTIX_HISTORY_DEFINITION, historyEntry)],
      );
      if (wasWritten) return "written";
      return (await hasTicket(database, ticketId)) ? "duplicate" : "missing";
    },
    async listForTicket(definition, ticketId, orderFields) {
      // Read first: a record leaves this list only once its collection has it.
      const pending = await listPendingDocuments(
        database,
        definition,
        ticketId,
      );
      const stored = await openCollection(database, definition)
        .find({ ticketId })
        .sort(orderFields.map((field): [string, 1] => [field, 1]))
        .toArray();
      const documents = mergeDocuments(stored, pending, orderFields);
      return readDocuments(definition, documents);
    },
  };
}

/**
 * Changes a ticket and adds records to it as one step. MongoDB can only change
 * a single document atomically without a replica set, so the records are first
 * saved inside the ticket. Returns whether a ticket matched the filter.
 */
async function writeWithRecords(
  database: QuickTixMongodbDatabase,
  filter: StoredFilter,
  records: PendingRecord[],
  changes: Record<string, unknown> = {},
): Promise<boolean> {
  const tickets = openCollection(database, QUICKTIX_TICKET_DEFINITION);
  const update = {
    ...changes,
    $push: { pendingRecords: { $each: records } },
  };
  const ticket = await tickets.findOneAndUpdate(filter, update, {
    returnDocument: "after",
  });
  if (!ticket) return false;
  // The write has succeeded by now. If moving fails, reads still find the
  // records inside the ticket, and its next write moves them.
  await movePendingRecords(database, ticket).catch(() => undefined);
  return true;
}

async function movePendingRecords(
  database: QuickTixMongodbDatabase,
  ticket: StoredDocument,
): Promise<void> {
  const pending = readPendingRecords(ticket);
  for (const definition of TICKET_RECORD_DEFINITIONS) {
    const documents = pending
      .filter(({ table }) => table === definition.table)
      .map(({ document }) => document);
    await insertNewDocuments(database, definition, documents);
  }
  const keys = pending.map(({ key }) => key);
  const update = {
    $pull: { pendingRecords: { key: { $in: keys } } },
  };
  await openCollection(database, QUICKTIX_TICKET_DEFINITION).updateOne(
    { _id: ticket._id },
    update,
  );
}

function toPendingRecord<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  record: StoredRecord,
): PendingRecord {
  const { table } = definition;
  const document = toDocument(definition, record);
  return { key: `${table}:${document._id}`, table, document };
}

function readPendingRecords(ticket: StoredDocument | null): PendingRecord[] {
  return (ticket?.["pendingRecords"] ?? []) as PendingRecord[];
}

async function listPendingDocuments(
  database: QuickTixMongodbDatabase,
  { table }: { table: string },
  ticketId: string,
): Promise<StoredDocument[]> {
  const tickets = openCollection(database, QUICKTIX_TICKET_DEFINITION);
  const pending = readPendingRecords(await tickets.findOne({ _id: ticketId }));
  return pending
    .filter((record) => record.table === table)
    .map(({ document }) => document);
}

function mergeDocuments(
  stored: StoredDocument[],
  pending: StoredDocument[],
  orderFields: string[],
): StoredDocument[] {
  if (pending.length === 0) return stored;
  const documents = new Map(
    [...pending, ...stored].map((document) => [document._id, document]),
  );
  return [...documents.values()].sort((first, second) =>
    compareDocuments(first, second, orderFields),
  );
}

function compareDocuments(
  first: StoredDocument,
  second: StoredDocument,
  orderFields: string[],
): number {
  for (const field of orderFields) {
    const left = first[field] as string | Date;
    const right = second[field] as string | Date;
    if (left < right) return -1;
    if (left > right) return 1;
  }
  return 0;
}

async function hasTicket(
  database: QuickTixMongodbDatabase,
  ticketId: string,
): Promise<boolean> {
  const tickets = openCollection(database, QUICKTIX_TICKET_DEFINITION);
  return (await tickets.findOne({ _id: ticketId })) !== null;
}

function createIdentityMethods(
  database: QuickTixMongodbDatabase,
): QuickTixIdentityMethods {
  const definition = QUICKTIX_IDENTITY_LINK_DEFINITION;
  const collection = openCollection(database, definition);
  const findLink = async (anonymousId: string) => {
    const document = await collection.findOne({ _id: anonymousId });
    return document && readDocument(definition, document);
  };
  return {
    quickTixGetIdentityLink: findLink,
    async quickTixInsertIdentityLink(link) {
      await insertNewRecords(database, definition, [link]);
      const stored = await findLink(link.anonymousId);
      if (stored) return stored;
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
  database: QuickTixMongodbDatabase,
  { table }: { table: string },
): StoredCollection {
  // QuickTix writes every document itself, so it knows their shape.
  return database.collection(table) as StoredCollection;
}

/** Inserts what is missing and leaves already stored records untouched. */
async function insertNewRecords<StoredRecord>(
  database: QuickTixMongodbDatabase,
  definition: QuickTixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
): Promise<void> {
  const documents = records.map((record) => toDocument(definition, record));
  await insertNewDocuments(database, definition, documents);
}

function toDocument<StoredRecord>(
  definition: QuickTixRecordDefinition<StoredRecord>,
  record: StoredRecord,
): StoredDocument {
  const document = quickTixWithNativeDates(definition, record);
  const _id = definition.keys.map((key) => String(document[key])).join(":");
  return { ...document, _id };
}

async function insertNewDocuments(
  database: QuickTixMongodbDatabase,
  definition: { table: string },
  documents: StoredDocument[],
): Promise<void> {
  if (documents.length === 0) return;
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
}: QuickTixTicketOccurrence): Record<string, unknown> {
  const time = new Date(occurredAt);
  return {
    $inc: { occurrenceCount: 1 },
    $set: { lastOccurredAt: time, updatedAt: time },
    ...(affectedUserId !== null && {
      $addToSet: { affectedUserIds: affectedUserId },
    }),
  };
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
  return active.length > 0 ? { $and: active } : {};
}
