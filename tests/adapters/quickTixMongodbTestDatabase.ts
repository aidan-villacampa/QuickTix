import type { Db } from "mongodb";

type Document = Record<string, unknown>;
type Operator = (value: unknown, operand: unknown) => boolean;

const DUPLICATE_KEY = 11_000;

const OPERATORS: Record<string, Operator> = {
  $in: (value, operand) =>
    (operand as unknown[]).some((item) => isEqual(value, item)),
  $ne: (value, operand) => !isEqual(value, operand),
  $lt: (value, operand) => toComparable(value) < toComparable(operand),
  $gte: (value, operand) => toComparable(value) >= toComparable(operand),
};

/**
 * Imitates the parts of MongoDB the adapter uses. Each operation is atomic, as
 * it is for single documents. It cannot show how a real server behaves.
 */
export function createFakeMongodbDatabase() {
  const collections = new Map<string, Document[]>();
  const listDocuments = (name: string) => {
    const documents = collections.get(name) ?? [];
    collections.set(name, documents);
    return documents;
  };
  const database = {
    collection: (name: string) => createFakeCollection(listDocuments(name)),
  } as unknown as Db;
  return { database, listDocuments };
}

function createFakeCollection(documents: Document[]) {
  const select = (filter: Document) =>
    documents.filter((document) => matches(document, filter));
  const remove = (doomed: Document[]) => {
    const kept = documents.filter((document) => !doomed.includes(document));
    documents.splice(0, documents.length, ...kept);
    return Promise.resolve({ deletedCount: doomed.length });
  };
  const update = (filter: Document, changes: Document) => {
    const [document] = select(filter);
    if (!document) return null;
    const changed = applyUpdate(structuredClone(document), changes);
    assertUnique(
      documents.filter((other) => other !== document),
      changed,
    );
    return Object.assign(document, changed);
  };
  return {
    find: (filter: Document) => createFakeCursor(select(filter)),
    findOne: (filter: Document) =>
      Promise.resolve(structuredClone(select(filter)[0] ?? null)),
    async insertOne(document: Document) {
      await Promise.resolve();
      assertUnique(documents, document);
      documents.push(structuredClone(document));
    },
    async insertMany(candidates: Document[]) {
      await Promise.resolve();
      const isStored = ({ _id }: Document) =>
        documents.some((document) => document["_id"] === _id);
      const rejected = candidates.filter(isStored);
      documents.push(
        ...structuredClone(candidates.filter((item) => !isStored(item))),
      );
      if (rejected.length > 0) throw duplicateKeyError();
    },
    async updateOne(filter: Document, changes: Document) {
      await Promise.resolve();
      update(filter, changes);
    },
    async findOneAndUpdate(filter: Document, changes: Document) {
      await Promise.resolve();
      return structuredClone(update(filter, changes));
    },
    deleteOne: (filter: Document) => remove(select(filter).slice(0, 1)),
    deleteMany: (filter: Document) => remove(select(filter)),
  };
}

function createFakeCursor(documents: Document[]) {
  return {
    sort(order: Record<string, 1 | -1> | [string, 1 | -1][]) {
      const fields = Array.isArray(order) ? order : Object.entries(order);
      const sorted = [...documents].sort((first, second) => {
        for (const [field, direction] of fields) {
          const left = toComparable(first[field]);
          const right = toComparable(second[field]);
          if (left !== right) return left < right ? -direction : direction;
        }
        return 0;
      });
      return createFakeCursor(sorted);
    },
    limit: (count: number) =>
      createFakeCursor(count === 0 ? documents : documents.slice(0, count)),
    toArray: () => Promise.resolve(structuredClone(documents)),
  };
}

function applyUpdate(document: Document, update: Document): Document {
  const each = (operator: string) =>
    Object.entries((update[operator] ?? {}) as Document);
  const listOf = (field: string) => (document[field] ?? []) as unknown[];
  for (const [field, value] of each("$set")) document[field] = value;
  for (const [field, value] of each("$inc")) {
    document[field] = Number(document[field]) + Number(value);
  }
  for (const [field, value] of each("$push")) {
    const { $each } = value as { $each: unknown[] };
    document[field] = [...listOf(field), ...$each];
  }
  for (const [field, value] of each("$addToSet")) {
    const isListed = listOf(field).includes(value);
    if (!isListed) document[field] = [...listOf(field), value];
  }
  for (const [field, condition] of each("$pull")) {
    document[field] = listOf(field).filter(
      (item) => !matches(item as Document, condition as Document),
    );
  }
  return structuredClone(document);
}

function assertUnique(others: Document[], document: Document): void {
  const { _id, openFingerprint } = document;
  const isTaken = others.some(
    (other) =>
      other["_id"] === _id ||
      (typeof openFingerprint === "string" &&
        other["openFingerprint"] === openFingerprint),
  );
  if (isTaken) throw duplicateKeyError();
}

function duplicateKeyError(): Error {
  return Object.assign(new Error("duplicate key"), { code: DUPLICATE_KEY });
}

function matches(document: Document, filter: Document): boolean {
  return Object.entries(filter).every(([field, condition]) => {
    const parts = condition as Document[];
    if (field === "$and") return parts.every((part) => matches(document, part));
    if (field === "$or") return parts.some((part) => matches(document, part));
    return matchesField(readPath(document, field), condition);
  });
}

/** Reads `list.field` as the list of that field's values. */
function readPath(document: Document, path: string): unknown {
  const [field = "", nestedField] = path.split(".");
  const value = document[field] ?? null;
  if (nestedField === undefined || !Array.isArray(value)) return value;
  return (value as Document[]).map((item) => item[nestedField]);
}

function matchesField(value: unknown, condition: unknown): boolean {
  if (!isOperatorObject(condition)) return isEqual(value, condition);
  return Object.entries(condition).every(([name, operand]) => {
    const operator = OPERATORS[name];
    if (!operator) throw new Error(`Unsupported operator ${name}`);
    return operator(value, operand);
  });
}

function isOperatorObject(condition: unknown): condition is Document {
  if (typeof condition !== "object" || condition === null) return false;
  return Object.keys(condition).some((key) => key.startsWith("$"));
}

/** MongoDB matches a list as a whole, or when one of its items matches. */
function isEqual(value: unknown, expected: unknown): boolean {
  if (JSON.stringify(value) === JSON.stringify(expected)) return true;
  return Array.isArray(value) && value.includes(expected);
}

function toComparable(value: unknown): string | number {
  return value instanceof Date ? value.getTime() : (value as string);
}
