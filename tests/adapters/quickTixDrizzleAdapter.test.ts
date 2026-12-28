import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, expect, expectTypeOf, it } from "vitest";

import * as quickTixDrizzle from "../../src/adapters/drizzle";
import {
  buildTestTicket,
  describeQuickTixAdapterConformance,
} from "./quickTixAdapterConformance";

const { createQuickTixDrizzleAdapter } = quickTixDrizzle;

// Running on the SQL schema proves that the table definitions match it.
const schema = await readFile(
  new URL("../../schema/postgres.sql", import.meta.url),
  "utf8",
);
const connection = new PGlite();
await connection.exec(schema);
const database = drizzle({ client: connection, schema: quickTixDrizzle });

afterAll(() => connection.close());

async function createEmptyAdapter() {
  await connection.exec(
    "TRUNCATE quicktix_log_events, quicktix_tickets, quicktix_identity_links CASCADE",
  );
  return createQuickTixDrizzleAdapter({ database });
}

describeQuickTixAdapterConformance("drizzle (PGlite)", createEmptyAdapter);

it("keeps history text that looks like JSON as text", async () => {
  const adapter = await createEmptyAdapter();
  await adapter.quickTixInsertTicket(buildTestTicket());
  const entry = {
    historyId: "history-1",
    ticketId: "ticket-1",
    actorId: null,
    actorRole: "developer" as const,
    field: "title",
    previousValue: "123",
    nextValue: "true",
    createdAt: "2026-01-01T10:00:00.000Z",
  };
  await adapter.quickTixInsertTicketHistoryEntries([entry]);
  expect(await adapter.quickTixListTicketHistoryEntries("ticket-1")).toEqual([
    entry,
  ]);
});

it("accepts databases from other PostgreSQL drivers", () => {
  expectTypeOf<
    NodePgDatabase<typeof quickTixDrizzle>
  >().toExtend<quickTixDrizzle.QuickTixDrizzleDatabase>();
});
