import { tixFixHasErrorCode } from "../shared/tixFixRecordDefinitions";
import { createTixFixSqlStorage } from "../shared/createTixFixSqlStorage";
import type { TixFixStorageAdapter } from "../TixFixStorageAdapter";

type MysqlParameter = string | number | null;

/** Matches pools and connections from `mysql2/promise`. */
export interface TixFixMysqlPool {
  execute(
    text: string,
    parameters: MysqlParameter[],
  ): Promise<[unknown, unknown]>;
}

export interface TixFixMysqlAdapterConfig {
  /** The host app's existing connection pool. TixFix never closes it. */
  pool: TixFixMysqlPool;
}

const UNIQUE_VIOLATION_CODES = ["ER_DUP_ENTRY"];

/** Stores TixFix data in MySQL 8. Apply `schema/mysql.sql` first. */
export function createTixFixMysqlAdapter({
  pool,
}: TixFixMysqlAdapterConfig): TixFixStorageAdapter {
  return createTixFixSqlStorage({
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
      tixFixHasErrorCode(error, UNIQUE_VIOLATION_CODES),
  });
}
