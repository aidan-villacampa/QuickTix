/** The operations QuickTix uses on each collection. */
export interface QuickTixMongodbCollection {
  find(filter: object): QuickTixMongodbCursor;
  findOne(filter: object): Promise<object | null>;
  insertOne(document: object): Promise<unknown>;
  insertMany(
    documents: object[],
    options: { ordered: boolean },
  ): Promise<unknown>;
  updateOne(filter: object, update: object): Promise<unknown>;
  findOneAndUpdate(
    filter: object,
    update: object,
    options: { returnDocument: "after" },
  ): Promise<object | null>;
  deleteOne(filter: object): Promise<unknown>;
  deleteMany(filter: object): Promise<{ deletedCount: number }>;
  createIndex(key: Record<string, 1 | -1>): Promise<unknown>;
  createIndexes(indexes: QuickTixMongodbIndex[]): Promise<unknown>;
}

export interface QuickTixMongodbCursor {
  sort(order: [string, 1 | -1][]): QuickTixMongodbCursor;
  limit(count: number): QuickTixMongodbCursor;
  toArray(): Promise<object[]>;
}

export interface QuickTixMongodbIndex {
  key: Record<string, 1 | -1>;
  unique?: boolean;
  partialFilterExpression?: object;
}

/** Matches a `Db` from the `mongodb` driver, version 6 or later. */
export interface QuickTixMongodbDatabase {
  collection(name: string): QuickTixMongodbCollection;
}
