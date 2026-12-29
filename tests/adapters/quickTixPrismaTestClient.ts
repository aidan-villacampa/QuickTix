import type {
  QuickTixPrismaClient,
  QuickTixPrismaDelegate,
  QuickTixPrismaModels,
} from "../../src/adapters/prisma";

type Row = Record<string, unknown>;

interface PrismaQuery {
  where?: Row;
  data?: Row | Row[];
  orderBy?: Record<string, "asc" | "desc">[];
  take?: number;
  skipDuplicates?: boolean;
}

interface FakeModel {
  keys: string[];
  jsonFields: string[];
  uniqueField?: string;
}

const JSON_FIELDS = [
  "data",
  "tags",
  "affectedUserIds",
  "environment",
  "previousValue",
  "nextValue",
];

/** Imitates the parts of Prisma the adapter uses, including its JSON rules. */
export function createFakePrismaClient(): QuickTixPrismaClient {
  const tables: Row[][] = [];
  const createModel = (model: Omit<FakeModel, "jsonFields">) => {
    const rows: Row[] = [];
    tables.push(rows);
    return createFakeDelegate(rows, { ...model, jsonFields: JSON_FIELDS });
  };
  const quickTixTicket = createModel({
    keys: ["ticketId"],
    uniqueField: "openFingerprint",
  });
  const attachedModels = {
    quickTixTicketTrailEvent: createModel({ keys: ["ticketId", "eventId"] }),
    quickTixTicketComment: createModel({ keys: ["commentId"] }),
    quickTixTicketAttachment: createModel({ keys: ["attachmentId"] }),
    quickTixTicketHistoryEntry: createModel({ keys: ["historyId"] }),
  };
  const models: QuickTixPrismaModels = {
    ...attachedModels,
    quickTixLogEvent: createModel({ keys: ["eventId"] }),
    quickTixIdentityLink: createModel({ keys: ["anonymousId"] }),
    quickTixTicket: {
      ...quickTixTicket,
      async deleteMany(query: object) {
        for (const delegate of Object.values(attachedModels)) {
          await delegate.deleteMany(query);
        }
        return quickTixTicket.deleteMany(query);
      },
    },
  };
  return { ...models, $transaction: createTransactionRunner(tables, models) };
}

/** Runs one transaction at a time, as row locks on one ticket would. */
function createTransactionRunner(
  tables: Row[][],
  models: QuickTixPrismaModels,
): QuickTixPrismaClient["$transaction"] {
  let previous: Promise<unknown> = Promise.resolve();
  const attempt = async <Result>(
    action: (models: QuickTixPrismaModels) => Promise<Result>,
  ) => {
    const snapshots = tables.map((rows) => structuredClone(rows));
    try {
      return await action(models);
    } catch (error) {
      for (const [index, rows] of tables.entries()) {
        rows.splice(0, rows.length, ...(snapshots[index] ?? []));
      }
      throw error;
    }
  };
  return (action) => {
    const current = previous.then(() => attempt(action));
    previous = current.catch(() => undefined);
    return current;
  };
}

function createFakeDelegate(
  rows: Row[],
  model: FakeModel,
): QuickTixPrismaDelegate {
  const select = ({ where = {} }: PrismaQuery) =>
    rows.filter((row) => matches(row, where));
  return {
    createMany(query: PrismaQuery) {
      for (const data of [query.data ?? []].flat()) {
        insertRow(rows, model, data, query.skipDuplicates ?? false);
      }
      return Promise.resolve();
    },
    findMany(query: PrismaQuery) {
      const sorted = select(query).sort((first, second) =>
        compareRows(first, second, query.orderBy ?? []),
      );
      return Promise.resolve(structuredClone(sorted.slice(0, query.take)));
    },
    findUnique(query: PrismaQuery) {
      return Promise.resolve(structuredClone(select(query)[0] ?? null));
    },
    async updateMany(query: PrismaQuery) {
      const matching = select(query);
      for (const row of matching)
        updateRow(rows, model, row, query.data as Row);
      await Promise.resolve();
      return { count: matching.length };
    },
    deleteMany(query: PrismaQuery) {
      const matching = new Set(select(query));
      const kept = rows.filter((row) => !matching.has(row));
      rows.splice(0, rows.length, ...kept);
      return Promise.resolve({ count: matching.size });
    },
  };
}

function insertRow(
  rows: Row[],
  model: FakeModel,
  data: Row,
  skipDuplicates: boolean,
): void {
  for (const field of model.jsonFields) {
    if (data[field] === null) throw new Error(`${field} must not be null`);
  }
  const isDuplicate = rows.some((row) =>
    model.keys.every((key) => row[key] === data[key]),
  );
  if (isDuplicate && skipDuplicates) return;
  if (isDuplicate) throw uniqueConstraintError();
  assertUnique(rows, model, data);
  rows.push(toStoredRow(data));
}

function updateRow(rows: Row[], model: FakeModel, row: Row, data: Row): void {
  const others = rows.filter((other) => other !== row);
  assertUnique(others, model, data);
  const { occurrenceCount } = data;
  const isIncrement =
    typeof occurrenceCount === "object" && occurrenceCount !== null;
  Object.assign(row, toStoredRow(data), {
    ...(isIncrement && { occurrenceCount: Number(row["occurrenceCount"]) + 1 }),
  });
}

function assertUnique(
  rows: Row[],
  { uniqueField }: FakeModel,
  data: Row,
): void {
  const value = uniqueField ? data[uniqueField] : null;
  if (value === null || value === undefined) return;
  if (rows.some((row) => row[uniqueField ?? ""] === value)) {
    throw uniqueConstraintError();
  }
}

function uniqueConstraintError(): Error {
  return Object.assign(new Error("Unique constraint"), { code: "P2002" });
}

function toStoredRow(data: Row): Row {
  const entries = Object.entries(data).map(([field, value]) => {
    if (/At$/.test(field)) return [field, new Date(value as string)];
    if (field === "sizeBytes") return [field, BigInt(value as number)];
    return [field, structuredClone(value)];
  });
  return Object.fromEntries(entries) as Row;
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([field, condition]) => {
    if (field === "AND") {
      return (condition as Row[]).every((part) => matches(row, part));
    }
    if (field === "OR") {
      return (condition as Row[]).some((part) => matches(row, part));
    }
    return matchesField(row[field] ?? null, condition);
  });
}

function matchesField(value: unknown, condition: unknown): boolean {
  if (typeof condition !== "object" || condition === null) {
    return toComparable(value) === toComparable(condition, value);
  }
  const operators: Record<string, (operand: unknown) => boolean> = {
    in: (operand) => (operand as unknown[]).includes(value),
    lt: (operand) => toComparable(value) < toComparable(operand, value),
    gte: (operand) => toComparable(value) >= toComparable(operand, value),
    equals: (operand) => JSON.stringify(value) === JSON.stringify(operand),
    array_contains: (operand) =>
      (operand as unknown[]).every((item) =>
        (value as unknown[]).includes(item),
      ),
  };
  return Object.entries(condition).every(([operator, operand]) => {
    const evaluate = operators[operator];
    if (!evaluate) throw new Error(`Unsupported operator ${operator}`);
    return evaluate(operand);
  });
}

/** Prisma compares ISO strings with DateTime columns as points in time. */
function toComparable(value: unknown, storedValue: unknown = value) {
  if (storedValue instanceof Date) {
    return new Date(value as string | Date).getTime();
  }
  return value as string | number;
}

function compareRows(
  first: Row,
  second: Row,
  orderBy: Record<string, "asc" | "desc">[],
): number {
  for (const [field, direction] of orderBy.flatMap(Object.entries<string>)) {
    const left = toComparable(first[field]);
    const right = toComparable(second[field]);
    if (left === right) continue;
    return left < right === (direction === "asc") ? -1 : 1;
  }
  return 0;
}
