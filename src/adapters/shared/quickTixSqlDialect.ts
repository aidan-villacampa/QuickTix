import { QUICKTIX_STORAGE_INSERT_CHUNK_SIZE } from "../../shared/quickTixConstants";
import type { QuickTixIdentityScope } from "../QuickTixStorageAdapter";
import {
  quickTixListFields,
  quickTixReadRecord,
  quickTixSplitIntoChunks,
  quickTixToColumnName,
  type QuickTixFieldKind,
  type QuickTixRecordDefinition,
} from "./quickTixRecordDefinitions";

export interface QuickTixSqlResult {
  rows: Record<string, unknown>[];
  affectedRows: number;
}

/** The places where PostgreSQL and MySQL need different SQL. */
export interface QuickTixSqlDialect {
  run: (text: string, parameters: unknown[]) => Promise<QuickTixSqlResult>;
  placeholder: (position: number) => string;
  /** Wraps a placeholder that holds serialised JSON. */
  writeJson: (placeholder: string) => string;
  /** Selects a JSON column as text, so that every driver returns the same. */
  readJson: (column: string) => string;
  /** Tests whether a JSON list holds a string. */
  listContains: (column: string, placeholder: string) => string;
  /** Adds a string to the end of a JSON list. */
  listAppend: (column: string, placeholder: string) => string;
  /** Ends an insert that skips rows whose key is already stored. */
  skipDuplicates: (keyColumn: string) => string;
  isUniqueViolation: (error: unknown) => boolean;
}

/** Collects parameters while SQL text is assembled. Values never enter the text. */
export class QuickTixSqlStatement {
  readonly parameters: unknown[] = [];
  readonly dialect: QuickTixSqlDialect;

  constructor(dialect: QuickTixSqlDialect) {
    this.dialect = dialect;
  }

  bind(value: unknown): string {
    this.parameters.push(value);
    return this.dialect.placeholder(this.parameters.length);
  }

  bindField(value: unknown, kind: QuickTixFieldKind): string {
    if (kind !== "json") return this.bind(value);
    return this.dialect.writeJson(this.bind(JSON.stringify(value)));
  }

  isIn(column: string, values: readonly string[]): string {
    if (values.length === 0) return "1 = 0";
    const placeholders = values.map((value) => this.bind(value));
    return `${column} IN (${placeholders.join(", ")})`;
  }

  isInScope(
    { userId, anonymousIds }: QuickTixIdentityScope,
    userColumn: string,
    anonymousColumn: string,
  ): string {
    const ownsAsUser =
      userId === null ? "1 = 0" : `${userColumn} = ${this.bind(userId)}`;
    const ownsAsVisitor = this.isIn(anonymousColumn, anonymousIds);
    return `(${ownsAsUser} OR (${userColumn} IS NULL AND ${ownsAsVisitor}))`;
  }

  run(text: string): Promise<QuickTixSqlResult> {
    return this.dialect.run(text, this.parameters);
  }
}

export async function quickTixInsertRows<StoredRecord>(
  dialect: QuickTixSqlDialect,
  definition: QuickTixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
  suffix = "",
): Promise<void> {
  const fields = quickTixListFields(definition);
  const columns = fields
    .map(([field]) => quickTixToColumnName(field))
    .join(", ");
  const chunks = quickTixSplitIntoChunks(
    records,
    QUICKTIX_STORAGE_INSERT_CHUNK_SIZE,
  );
  for (const chunk of chunks) {
    const statement = new QuickTixSqlStatement(dialect);
    const rows = chunk.map((record) => {
      const values = fields.map(([field, kind]) =>
        statement.bindField(record[field], kind),
      );
      return `(${values.join(", ")})`;
    });
    await statement.run(
      `INSERT INTO ${definition.table} (${columns}) VALUES ${rows.join(", ")} ${suffix}`,
    );
  }
}

/** Selects whole records. `buildClauses` returns everything after the table name. */
export async function quickTixSelectRows<StoredRecord>(
  dialect: QuickTixSqlDialect,
  definition: QuickTixRecordDefinition<StoredRecord>,
  buildClauses: (statement: QuickTixSqlStatement) => string,
): Promise<StoredRecord[]> {
  const columns = quickTixListFields(definition).map(([field, kind]) => {
    const column = quickTixToColumnName(field);
    return kind === "json"
      ? `${dialect.readJson(column)} AS ${column}`
      : column;
  });
  const statement = new QuickTixSqlStatement(dialect);
  const clauses = buildClauses(statement);
  const { rows } = await statement.run(
    `SELECT ${columns.join(", ")} FROM ${definition.table} ${clauses}`,
  );
  return rows.map((row) =>
    quickTixReadRecord(
      definition,
      (field) => row[quickTixToColumnName(field)],
      (text) => JSON.parse(String(text)) as unknown,
    ),
  );
}
