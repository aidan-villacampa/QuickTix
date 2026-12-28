import { readFile } from "node:fs/promises";
import { createPool } from "mysql2/promise";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  createQuickTixMysqlAdapter,
  type QuickTixMysqlPool,
} from "../../src/adapters/mysql";
import {
  buildTestLogEvent,
  buildTestTicket,
  describeQuickTixAdapterConformance,
} from "./quickTixAdapterConformance";

function createStubPool(...results: unknown[]) {
  const execute = vi.fn<QuickTixMysqlPool["execute"]>();
  for (const result of results) execute.mockResolvedValueOnce([result, null]);
  return { execute };
}

describe("mysql adapter statements", () => {
  it("binds one value per placeholder", async () => {
    const pool = createStubPool([]);
    await createQuickTixMysqlAdapter({ pool }).quickTixListTickets({
      reporterScope: { userId: "user-1", anonymousIds: ["a", "b"] },
      statuses: ["open"],
      assigneeId: "developer-1",
      tag: "billing",
      after: { createdAt: "2026-01-01T00:00:00.000Z", ticketId: "t" },
      limit: 5,
    });
    const [text, parameters] = pool.execute.mock.calls[0] ?? [];
    expect(text?.match(/\?/g)).toHaveLength(parameters?.length ?? 0);
    expect(parameters).toEqual([
      "user-1",
      "a",
      "b",
      "open",
      "developer-1",
      "billing",
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
      "t",
    ]);
    expect(text).toContain("LIMIT 5");
  });

  it("skips repeated events and reads JSON as text", async () => {
    const event = buildTestLogEvent();
    const pool = createStubPool({ affectedRows: 1 }, [
      {
        event_id: event.eventId,
        user_id: event.userId,
        anonymous_id: null,
        session_id: event.sessionId,
        kind: event.kind,
        name: event.name,
        data: JSON.stringify(event.data),
        occurred_at: event.occurredAt,
      },
    ]);
    const adapter = createQuickTixMysqlAdapter({ pool });
    await adapter.quickTixInsertLogEvents([event]);
    expect(pool.execute.mock.calls[0]?.[0]).toContain(
      "ON DUPLICATE KEY UPDATE event_id = event_id",
    );
    const stored = await adapter.quickTixListLogEvents({
      scope: { userId: "user-1", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(stored).toEqual([event]);
  });

  it("reports duplicate fingerprints and rethrows other errors", async () => {
    const pool = createStubPool();
    const adapter = createQuickTixMysqlAdapter({ pool });
    pool.execute.mockRejectedValueOnce(
      Object.assign(new Error("duplicate"), { code: "ER_DUP_ENTRY" }),
    );
    expect(await adapter.quickTixInsertTicket(buildTestTicket())).toBe(
      "conflict",
    );
    pool.execute.mockRejectedValueOnce(new Error("gone away"));
    await expect(
      adapter.quickTixInsertTicket(buildTestTicket()),
    ).rejects.toThrow("gone away");
  });
});

const mysqlUrl = process.env["QUICKTIX_TEST_MYSQL_URL"];

describe.skipIf(!mysqlUrl)("live MySQL", () => {
  const pool = createPool({ uri: mysqlUrl ?? "", multipleStatements: true });
  afterAll(() => pool.end());
  describeQuickTixAdapterConformance("mysql", async () => {
    const schemaUrl = new URL("../../schema/mysql.sql", import.meta.url);
    await pool.query(await readFile(schemaUrl, "utf8"));
    await pool.query(
      "DELETE FROM quicktix_log_events; DELETE FROM quicktix_tickets; DELETE FROM quicktix_identity_links",
    );
    return createQuickTixMysqlAdapter({ pool });
  });
});
