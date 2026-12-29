import { QuickTixError } from "../../shared/QuickTixError";
import type { QuickTixStorageAdapter } from "../QuickTixStorageAdapter";
import { createQuickTixSqlStorage } from "../shared/createQuickTixSqlStorage";
import { quickTixHasErrorCode } from "../shared/quickTixRecordDefinitions";
import type { QuickTixSqlDialect } from "../shared/quickTixSqlDialect";
import { quickTixCreateMysqlWrites } from "./quickTixMysqlWrites";

type MysqlParameter = string | number | null;

export interface QuickTixMysqlExecutor {
  execute(
    text: string,
    parameters: MysqlParameter[],
  ): Promise<[unknown, unknown]>;
}

/** Matches a connection taken from a `mysql2/promise` pool. */
export interface QuickTixMysqlConnection extends QuickTixMysqlExecutor {
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
}

/** Matches pools from `mysql2/promise`. */
export interface QuickTixMysqlPool extends QuickTixMysqlExecutor {
  getConnection(): Promise<QuickTixMysqlConnection>;
}

export interface QuickTixMysqlAdapterConfig {
  /** The host app's existing connection pool. QuickTix never closes it. */
  pool: QuickTixMysqlPool;
}

const UNIQUE_VIOLATION_CODES = ["ER_DUP_ENTRY"];

/** Stores QuickTix data in MySQL 8. Apply `schema/mysql.sql` first. */
export function createQuickTixMysqlAdapter({
  pool,
}: QuickTixMysqlAdapterConfig): QuickTixStorageAdapter {
  assertPool(pool);
  return createQuickTixSqlStorage(
    createMysqlDialect(pool),
    quickTixCreateMysqlWrites(pool, createMysqlDialect),
  );
}

/** A lone connection would mix the transactions of simultaneous requests. */
function assertPool(pool: Partial<QuickTixMysqlPool>): void {
  if (typeof pool.getConnection === "function") return;
  throw new QuickTixError(
    "invalid_configuration",
    "The MySQL adapter needs a pool, not a single connection",
  );
}

function createMysqlDialect(
  executor: QuickTixMysqlExecutor,
): QuickTixSqlDialect {
  return {
    async run(text, parameters) {
      const [result] = await executor.execute(
        text,
        parameters as MysqlParameter[],
      );
      if (Array.isArray(result)) {
        const rows = result as Record<string, unknown>[];
        return { rows, affectedRows: 0 };
      }
      const { affectedRows } = result as { affectedRows: number };
      return { rows: [], affectedRows };
    },
    placeholder: () => "?",
    writeJson: (placeholder) => placeholder,
    readJson: (column) => `CAST(${column} AS CHAR)`,
    listContains: (column, placeholder) =>
      `JSON_CONTAINS(${column}, JSON_QUOTE(${placeholder}))`,
    skipDuplicates: (keyColumn) =>
      `ON DUPLICATE KEY UPDATE ${keyColumn} = ${keyColumn}`,
    isUniqueViolation: (error) =>
      quickTixHasErrorCode(error, UNIQUE_VIOLATION_CODES),
  };
}
