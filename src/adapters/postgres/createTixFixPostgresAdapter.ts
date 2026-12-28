import { tixFixHasErrorCode } from "../shared/tixFixRecordDefinitions";
import { createTixFixSqlStorage } from "../shared/createTixFixSqlStorage";
import type { TixFixStorageAdapter } from "../TixFixStorageAdapter";

/** Matches `pg` pools and clients, and drivers with the same `query` method. */
export interface TixFixPostgresPool {
  query(
    text: string,
    parameters: unknown[],
  ): Promise<{
    rows: unknown[];
    rowCount?: number | null;
    affectedRows?: number;
  }>;
}

export interface TixFixPostgresAdapterConfig {
  /** The host app's existing connection pool. TixFix never closes it. */
  pool: TixFixPostgresPool;
}

const UNIQUE_VIOLATION_CODES = ["23505"];

/** Stores TixFix data in PostgreSQL. Apply `schema/postgres.sql` first. */
export function createTixFixPostgresAdapter({
  pool,
}: TixFixPostgresAdapterConfig): TixFixStorageAdapter {
  return createTixFixSqlStorage({
    async run(text, parameters) {
      const result = await pool.query(text, parameters);
      return {
        rows: result.rows as Record<string, unknown>[],
        affectedRows: result.rowCount ?? result.affectedRows ?? 0,
      };
    },
    placeholder: (position) => `$${position}`,
    writeJson: (placeholder) => `${placeholder}::text::jsonb`,
    readJson: (column) => `${column}::text`,
    listContains: (column, placeholder) =>
      `${column} @> jsonb_build_array(${placeholder}::text)`,
    listAppend: (column, placeholder) =>
      `${column} || jsonb_build_array(${placeholder}::text)`,
    skipDuplicates: (keyColumn) => `ON CONFLICT (${keyColumn}) DO NOTHING`,
    isUniqueViolation: (error) =>
      tixFixHasErrorCode(error, UNIQUE_VIOLATION_CODES),
  });
}
