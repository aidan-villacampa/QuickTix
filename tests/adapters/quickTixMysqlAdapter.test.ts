import { readFile } from "node:fs/promises";
import { createPool } from "mysql2/promise";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  createQuickTixMysqlAdapter,
  type QuickTixMysqlPool,
} from "../../src/adapters/mysql";
import type { QuickTixTicket } from "../../src/shared/quickTixTypes";
import {
  buildTestHistoryEntry,
  buildTestLogEvent,
  buildTestTicket,
  buildTestUpdate,
  describeQuickTixAdapterConformance,
} from "./quickTixAdapterConformance";

function createStubPool(...results: unknown[]) {
  const execute = vi.fn<QuickTixMysqlPool["execute"]>();
  for (const result of results) execute.mockResolvedValueOnce([result, null]);
  const connection = {
    execute,
    beginTransaction: vi.fn(() => Promise.resolve()),
    commit: vi.fn(() => Promise.resolve()),
    rollback: vi.fn(() => Promise.resolve()),
    release: vi.fn(),
  };
  return {
    execute,
    connection,
    getConnection: () => Promise.resolve(connection),
  };
}

function toTicketRow(ticket: QuickTixTicket): Record<string, unknown> {
  const isJson = (value: unknown) => typeof value === "object" && value;
  return Object.fromEntries(
    Object.entries(ticket).map(([field, value]: [string, unknown]) => [
      field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      isJson(value) ? JSON.stringify(value) : value,
    ]),
  );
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

describe("mysql adapter transactions", () => {
  const failWith = (code: string) => Object.assign(new Error(code), { code });
  const closing = buildTestUpdate({
    expected: { status: "open" },
    changes: { status: "closed" },
    historyEntries: [buildTestHistoryEntry()],
  });
  const written = { affectedRows: 1 };

  it("locks the ticket, then commits the change with its history", async () => {
    const row = toTicketRow(buildTestTicket());
    const pool = createStubPool([row], written, written);
    const adapter = createQuickTixMysqlAdapter({ pool });
    expect(await adapter.quickTixUpdateTicket(closing)).toBe("written");
    const statements = pool.execute.mock.calls.map(([text]) => text);
    expect(statements[0]).toMatch(/^SELECT .* FOR UPDATE$/);
    expect(statements[1]).toMatch(/^UPDATE quicktix_tickets/);
    expect(statements[2]).toMatch(/^INSERT INTO quicktix_ticket_history/);
    expect(pool.connection.commit).toHaveBeenCalledOnce();
    expect(pool.connection.release).toHaveBeenCalledOnce();
  });

  it("writes nothing when the ticket has changed or is gone", async () => {
    const row = toTicketRow(buildTestTicket({ status: "resolved" }));
    const pool = createStubPool([row], []);
    const adapter = createQuickTixMysqlAdapter({ pool });
    expect(await adapter.quickTixUpdateTicket(closing)).toBe("stale");
    expect(await adapter.quickTixUpdateTicket(closing)).toBe("missing");
    expect(pool.execute).toHaveBeenCalledTimes(2);
  });

  it("rolls everything back when the history cannot be stored", async () => {
    const row = toTicketRow(buildTestTicket());
    const pool = createStubPool([row], written);
    pool.execute.mockRejectedValueOnce(new Error("disk full"));
    const adapter = createQuickTixMysqlAdapter({ pool });
    await expect(adapter.quickTixUpdateTicket(closing)).rejects.toThrow(
      "disk full",
    );
    expect(pool.connection.rollback).toHaveBeenCalledOnce();
    expect(pool.connection.commit).not.toHaveBeenCalled();
    expect(pool.connection.release).toHaveBeenCalledOnce();
  });

  it("counts an occurrence again after a deadlock", async () => {
    const ticket = buildTestTicket({ affectedUserIds: ["user-1"] });
    const pool = createStubPool();
    pool.execute
      .mockRejectedValueOnce(failWith("ER_LOCK_DEADLOCK"))
      .mockResolvedValueOnce([[toTicketRow(ticket)], null])
      .mockResolvedValueOnce([written, null]);
    const adapter = createQuickTixMysqlAdapter({ pool });
    const counted = await adapter.quickTixRecordTicketOccurrence({
      openFingerprint: "same",
      affectedUserId: "user-2",
      occurredAt: ticket.createdAt,
    });
    expect(counted).toMatchObject({
      occurrenceCount: 2,
      affectedUserIds: ["user-1", "user-2"],
    });
    expect(pool.connection.rollback).toHaveBeenCalledOnce();
    expect(pool.connection.release).toHaveBeenCalledTimes(2);
  });

  it("refuses a single connection", () => {
    const { connection } = createStubPool();
    expect(() =>
      createQuickTixMysqlAdapter({
        pool: connection as unknown as QuickTixMysqlPool,
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_configuration" }));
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
