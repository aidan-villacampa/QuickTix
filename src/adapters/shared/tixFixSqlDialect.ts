import { TIXFIX_STORAGE_INSERT_CHUNK_SIZE } from "../../shared/tixFixConstants";
import type { TixFixIdentityScope } from "../TixFixStorageAdapter";
import {
  tixFixListFields,
  tixFixReadRecord,
  tixFixSplitIntoChunks,
  tixFixToColumnName,
  type TixFixFieldKind,
  type TixFixRecordDefinition,
} from "./tixFixRecordDefinitions";

export interface TixFixSqlResult {
  rows: Record<string, unknown>[];
  affectedRows: number;
}

/** The places where PostgreSQL and MySQL need different SQL. */
export interface TixFixSqlDialect {
  run: (text: string, parameters: unknown[]) => Promise<TixFixSqlResult>;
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
export class TixFixSqlStatement {
  readonly parameters: unknown[] = [];
  readonly dialect: TixFixSqlDialect;

  constructor(dialect: TixFixSqlDialect) {
    this.dialect = dialect;
  }

  bind(value: unknown): string {
    this.parameters.push(value);
    return this.dialect.placeholder(this.parameters.length);
  }

  bindField(value: unknown, kind: TixFixFieldKind): string {
    if (kind !== "json") return this.bind(value);
    return this.dialect.writeJson(this.bind(JSON.stringify(value)));
  }

  isIn(column: string, values: readonly string[]): string {
    if (values.length === 0) return "1 = 0";
    const placeholders = values.map((value) => this.bind(value));
    return `${column} IN (${placeholders.join(", ")})`;
  }

  isInScope(
    { userId, anonymousIds }: TixFixIdentityScope,
    userColumn: string,
    anonymousColumn: string,
  ): string {
    const ownsAsUser =
      userId === null ? "1 = 0" : `${userColumn} = ${this.bind(userId)}`;
    const ownsAsVisitor = this.isIn(anonymousColumn, anonymousIds);
    return `(${ownsAsUser} OR (${userColumn} IS NULL AND ${ownsAsVisitor}))`;
  }

  run(text: string): Promise<TixFixSqlResult> {
    return this.dialect.run(text, this.parameters);
  }
}

export async function tixFixInsertRows<StoredRecord>(
  dialect: TixFixSqlDialect,
  definition: TixFixRecordDefinition<StoredRecord>,
  records: StoredRecord[],
  suffix = "",
): Promise<void> {
  const fields = tixFixListFields(definition);
  const columns = fields.map(([field]) => tixFixToColumnName(field)).join(", ");
  const chunks = tixFixSplitIntoChunks(
    records,
    TIXFIX_STORAGE_INSERT_CHUNK_SIZE,
  );
  for (const chunk of chunks) {
    const statement = new TixFixSqlStatement(dialect);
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
export async function tixFixSelectRows<StoredRecord>(
  dialect: TixFixSqlDialect,
  definition: TixFixRecordDefinition<StoredRecord>,
  buildClauses: (statement: TixFixSqlStatement) => string,
): Promise<StoredRecord[]> {
  const columns = tixFixListFields(definition).map(([field, kind]) => {
    const column = tixFixToColumnName(field);
    return kind === "json"
      ? `${dialect.readJson(column)} AS ${column}`
      : column;
  });
  const statement = new TixFixSqlStatement(dialect);
  const clauses = buildClauses(statement);
  const { rows } = await statement.run(
    `SELECT ${columns.join(", ")} FROM ${definition.table} ${clauses}`,
  );
  return rows.map((row) =>
    tixFixReadRecord(
      definition,
      (field) => row[tixFixToColumnName(field)],
      (text) => JSON.parse(String(text)) as unknown,
    ),
  );
}
