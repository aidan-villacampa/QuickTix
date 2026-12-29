export interface QuickTixSupabaseResult {
  data: unknown;
  error: { message: string; code: string } | null;
  count?: number | null;
}

/** A request that is sent once it is awaited, and can be narrowed before. */
export interface QuickTixSupabaseRequest extends PromiseLike<QuickTixSupabaseResult> {
  eq(column: string, value: string): QuickTixSupabaseRequest;
  gte(column: string, value: string): QuickTixSupabaseRequest;
  lt(column: string, value: string): QuickTixSupabaseRequest;
  in(column: string, values: readonly string[]): QuickTixSupabaseRequest;
  contains(column: string, value: string): QuickTixSupabaseRequest;
  or(filters: string): QuickTixSupabaseRequest;
  order(
    column: string,
    options?: { ascending?: boolean },
  ): QuickTixSupabaseRequest;
  range(from: number, to: number): QuickTixSupabaseRequest;
}

/** The operations QuickTix uses on each table. */
export interface QuickTixSupabaseTable {
  select(): QuickTixSupabaseRequest;
  insert(row: object): PromiseLike<QuickTixSupabaseResult>;
  upsert(
    rows: object[],
    options: { onConflict: string; ignoreDuplicates: boolean },
  ): PromiseLike<QuickTixSupabaseResult>;
  delete(options?: { count: "exact" }): QuickTixSupabaseRequest;
}

/**
 * Matches a client from `@supabase/supabase-js`, version 2 or later, with or
 * without generated database types. Loosely typed, because comparing the full
 * query builder is too much for TypeScript.
 */
export interface QuickTixSupabaseClient {
  from(table: never): object;
  rpc(name: never, parameters: never): object;
}
