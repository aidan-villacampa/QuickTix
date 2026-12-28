import { quickTixHasErrorCode } from "../shared/quickTixRecordDefinitions";
import { createQuickTixSqlStorage } from "../shared/createQuickTixSqlStorage";
import type { QuickTixStorageAdapter } from "../QuickTixStorageAdapter";

type MysqlParameter = string | number | null;

/** Matches pools and connections from `mysql2/promise`. */
export interface QuickTixMysqlPool {
  execute(
    text: string,
    parameters: MysqlParameter[],
  ): Promise<[unknown, unknown]>;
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
  return createQuickTixSqlStorage({
    async run(text, parameters) {
      const [result] = await pool.execute(text, parameters as MysqlParameter[]);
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
    listAppend: (column, placeholder) =>
      `JSON_ARRAY_APPEND(${column}, '$', ${placeholder})`,
    skipDuplicates: (keyColumn) =>
      `ON DUPLICATE KEY UPDATE ${keyColumn} = ${keyColumn}`,
    isUniqueViolation: (error) =>
      quickTixHasErrorCode(error, UNIQUE_VIOLATION_CODES),
  });
}
