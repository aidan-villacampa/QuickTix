import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { createTixFixPostgresAdapter } from "../../src/adapters/postgres";
import {
  buildTestLogEvent,
  describeTixFixAdapterConformance,
} from "./tixFixAdapterConformance";

const schema = await readFile(
  new URL("../../schema/postgres.sql", import.meta.url),
  "utf8",
);
const EMPTY_TABLES =
  "TRUNCATE tixfix_log_events, tixfix_tickets, tixfix_identity_links CASCADE";

const database = new PGlite();
await database.exec(schema);

afterAll(() => database.close());

describeTixFixAdapterConformance("postgres (PGlite)", async () => {
  await database.exec(EMPTY_TABLES);
  return createTixFixPostgresAdapter({ pool: database });
});

describe("postgres adapter", () => {
  it("can apply its schema twice", async () => {
    await expect(database.exec(schema)).resolves.toBeDefined();
  });

  it("stores batches larger than one insert", async () => {
    await database.exec(EMPTY_TABLES);
    const adapter = createTixFixPostgresAdapter({ pool: database });
    const eventCount = 1_001;
    await adapter.tixFixInsertLogEvents(
      Array.from({ length: eventCount }, (_, index) =>
        buildTestLogEvent({ eventId: `event-${index}` }),
      ),
    );
    const stored = await adapter.tixFixListLogEvents({
      scope: { userId: "user-1", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(stored).toHaveLength(eventCount);
  });

  it("treats hostile values as data", async () => {
    await database.exec(EMPTY_TABLES);
    const adapter = createTixFixPostgresAdapter({ pool: database });
    const hostile = "'; DROP TABLE tixfix_tickets; --";
    await adapter.tixFixInsertLogEvents([
      buildTestLogEvent({ userId: hostile, name: hostile }),
    ]);
    const [stored] = await adapter.tixFixListLogEvents({
      scope: { userId: hostile, anonymousIds: [hostile] },
      occurredSince: null,
      limit: null,
    });
    expect(stored?.name).toBe(hostile);
    expect(await adapter.tixFixGetTicket(hostile)).toBeNull();
  });
});

const postgresUrl = process.env["TIXFIX_TEST_POSTGRES_URL"];

describe.skipIf(!postgresUrl)("live PostgreSQL", () => {
  const pool = new Pool({ connectionString: postgresUrl });
  afterAll(() => pool.end());
  describeTixFixAdapterConformance("postgres (pg)", async () => {
    await pool.query(schema);
    await pool.query(EMPTY_TABLES);
    return createTixFixPostgresAdapter({ pool });
  });
});
