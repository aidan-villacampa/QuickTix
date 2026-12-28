import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { createQuickTixPostgresAdapter } from "../../src/adapters/postgres";
import {
  buildTestLogEvent,
  describeQuickTixAdapterConformance,
} from "./quickTixAdapterConformance";

const schema = await readFile(
  new URL("../../schema/postgres.sql", import.meta.url),
  "utf8",
);
const EMPTY_TABLES =
  "TRUNCATE quicktix_log_events, quicktix_tickets, quicktix_identity_links CASCADE";

const database = new PGlite();
await database.exec(schema);

afterAll(() => database.close());

describeQuickTixAdapterConformance("postgres (PGlite)", async () => {
  await database.exec(EMPTY_TABLES);
  return createQuickTixPostgresAdapter({ pool: database });
});

describe("postgres adapter", () => {
  it("can apply its schema twice", async () => {
    await expect(database.exec(schema)).resolves.toBeDefined();
  });

  it("stores batches larger than one insert", async () => {
    await database.exec(EMPTY_TABLES);
    const adapter = createQuickTixPostgresAdapter({ pool: database });
    const eventCount = 1_001;
    await adapter.quickTixInsertLogEvents(
      Array.from({ length: eventCount }, (_, index) =>
        buildTestLogEvent({ eventId: `event-${index}` }),
      ),
    );
    const stored = await adapter.quickTixListLogEvents({
      scope: { userId: "user-1", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(stored).toHaveLength(eventCount);
  });

  it("treats hostile values as data", async () => {
    await database.exec(EMPTY_TABLES);
    const adapter = createQuickTixPostgresAdapter({ pool: database });
    const hostile = "'; DROP TABLE quicktix_tickets; --";
    await adapter.quickTixInsertLogEvents([
      buildTestLogEvent({ userId: hostile, name: hostile }),
    ]);
    const [stored] = await adapter.quickTixListLogEvents({
      scope: { userId: hostile, anonymousIds: [hostile] },
      occurredSince: null,
      limit: null,
    });
    expect(stored?.name).toBe(hostile);
    expect(await adapter.quickTixGetTicket(hostile)).toBeNull();
  });
});

const postgresUrl = process.env["QUICKTIX_TEST_POSTGRES_URL"];

describe.skipIf(!postgresUrl)("live PostgreSQL", () => {
  const pool = new Pool({ connectionString: postgresUrl });
  afterAll(() => pool.end());
  describeQuickTixAdapterConformance("postgres (pg)", async () => {
    await pool.query(schema);
    await pool.query(EMPTY_TABLES);
    return createQuickTixPostgresAdapter({ pool });
  });
});
