import { quickTixHasErrorCode } from "../shared/quickTixRecordDefinitions";
import { createQuickTixSqlStorage } from "../shared/createQuickTixSqlStorage";
import type { QuickTixStorageAdapter } from "../QuickTixStorageAdapter";

/** Matches `pg` pools and clients, and drivers with the same `query` method. */
export interface QuickTixPostgresPool {
  query(
    text: string,
    parameters: unknown[],
  ): Promise<{
    rows: unknown[];
    rowCount?: number | null;
    affectedRows?: number;
  }>;
}

export interface QuickTixPostgresAdapterConfig {
  /** The host app's existing connection pool. QuickTix never closes it. */
  pool: QuickTixPostgresPool;
}

const UNIQUE_VIOLATION_CODES = ["23505"];

/** Stores QuickTix data in PostgreSQL. Apply `schema/postgres.sql` first. */
export function createQuickTixPostgresAdapter({
  pool,
}: QuickTixPostgresAdapterConfig): QuickTixStorageAdapter {
  return createQuickTixSqlStorage({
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
      quickTixHasErrorCode(error, UNIQUE_VIOLATION_CODES),
  });
}
