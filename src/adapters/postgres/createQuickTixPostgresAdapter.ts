import { createQuickTixSqlStorage } from "../shared/createQuickTixSqlStorage";
import {
  quickTixCreatePostgresDialect,
  quickTixCreatePostgresWrites,
} from "../shared/quickTixPostgresStorage";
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

/** Stores QuickTix data in PostgreSQL. Apply `schema/postgres.sql` first. */
export function createQuickTixPostgresAdapter({
  pool,
}: QuickTixPostgresAdapterConfig): QuickTixStorageAdapter {
  const dialect = quickTixCreatePostgresDialect(async (text, parameters) => {
    const result = await pool.query(text, parameters);
    return {
      rows: result.rows as Record<string, unknown>[],
      affectedRows: result.rowCount ?? result.affectedRows ?? 0,
    };
  });
  return createQuickTixSqlStorage(
    dialect,
    quickTixCreatePostgresWrites(dialect),
  );
}
