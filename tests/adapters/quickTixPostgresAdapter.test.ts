import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  createQuickTixPostgresAdapter,
  type QuickTixPostgresPool,
} from "../../src/adapters/postgres";
import { createQuickTixServer, QUICKTIX_SYSTEM_CALLER } from "../../src/server";
import {
  buildTestHistoryEntry,
  buildTestLogEvent,
  buildTestTicket,
  buildTestUpdate,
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

describe("postgres adapter with competing requests", () => {
  const error = new Error("boom");

  /** Runs `compete` once, right after the first statement that matches. */
  function createInterruptedPool(
    pattern: RegExp,
    compete: () => Promise<unknown>,
  ): QuickTixPostgresPool {
    let isPending = true;
    return {
      async query(text, parameters) {
        const query = database.query(text, parameters);
        await query.catch(() => undefined);
        if (isPending && pattern.test(text)) {
          isPending = false;
          await compete();
        }
        return query;
      },
    };
  }

  function startServer(pool: QuickTixPostgresPool) {
    return createQuickTixServer({
      storage: createQuickTixPostgresAdapter({ pool }),
      resolveCaller: () => null,
    });
  }

  const listTickets = () =>
    createQuickTixPostgresAdapter({ pool: database }).quickTixListTickets({
      limit: 10,
    });

  beforeEach(() => database.exec(EMPTY_TABLES));

  it("counts a report that arrives between two statements", async () => {
    const rival = startServer(database);
    const server = startServer(
      createInterruptedPool(/UPDATE quicktix_tickets/, () =>
        rival.quickTixCaptureServerError(error, { userId: "bob" }),
      ),
    );
    const report = await server.quickTixCaptureServerError(error, {
      userId: "alice",
    });
    expect(report.grouped).toBe(true);
    expect(await listTickets()).toMatchObject([
      { occurrenceCount: 2, affectedUserIds: ["bob", "alice"] },
    ]);
  });

  it("counts a report whose ticket closes before it can join", async () => {
    const rival = startServer(database);
    const reportAndClose = async () => {
      const { ticketId } = await rival.quickTixCaptureServerError(error, {
        userId: "bob",
      });
      await rival.quickTixUpdateTicket(QUICKTIX_SYSTEM_CALLER, ticketId ?? "", {
        status: "closed",
      });
    };
    const server = startServer(
      createInterruptedPool(/UPDATE quicktix_tickets/, reportAndClose),
    );
    await server.quickTixCaptureServerError(error, { userId: "alice" });
    const tickets = await listTickets();
    expect(
      tickets.map(({ status, occurrenceCount, affectedUserIds }) => [
        status,
        occurrenceCount,
        affectedUserIds,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["closed", 1, ["bob"]],
        ["open", 1, ["alice"]],
      ]),
    );
    expect(tickets).toHaveLength(2);
  });

  it("changes nothing when the history cannot be stored", async () => {
    const adapter = createQuickTixPostgresAdapter({ pool: database });
    await adapter.quickTixInsertTicket(buildTestTicket());
    const historyEntry = buildTestHistoryEntry();
    const attempts = [
      adapter.quickTixUpdateTicket(
        buildTestUpdate({
          changes: { status: "closed" },
          historyEntries: [{ ...historyEntry, actorRole: null as never }],
        }),
      ),
      adapter.quickTixInsertTicketComment(
        {
          commentId: "comment-1",
          ticketId: "ticket-1",
          authorId: null,
          authorRole: "user",
          body: "Hello",
          visibility: "public",
          createdAt: historyEntry.createdAt,
        },
        { ...historyEntry, actorRole: null as never },
      ),
    ];
    for (const attempt of attempts) await expect(attempt).rejects.toThrow();
    expect((await adapter.quickTixGetTicket("ticket-1"))?.status).toBe("open");
    expect(await adapter.quickTixListTicketComments("ticket-1")).toEqual([]);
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
