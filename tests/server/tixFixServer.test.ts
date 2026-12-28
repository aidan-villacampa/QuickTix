import { describe, expect, it, vi } from "vitest";

import { createTixFixMemoryAdapter } from "../../src/adapters/memory";
import { TIXFIX_SYSTEM_CALLER } from "../../src/server";
import { TIXFIX_REDACTED_VALUE } from "../../src/shared/tixFixConstants";
import type { TixFixTicket } from "../../src/shared/tixFixTypes";
import {
  ALICE,
  BOB,
  buildEventInput,
  createTestServer,
  SUPPORT,
  TEST_NOW,
  VISITOR,
} from "./tixFixServerTestKit";

const TICKET_INPUT = {
  title: "Cannot pay",
  description: "Button does nothing",
};

describe("configuration", () => {
  it.each([
    { basePath: "api" },
    { lookback: { maxEvents: -1 } },
    { lookback: { maxAgeMinutes: 0 } },
    { retention: { logDays: Number.NaN } },
  ])("rejects %j", (config) => {
    expect(() => createTestServer(config)).toThrow(
      expect.objectContaining({ code: "invalid_configuration" }),
    );
  });
});

describe("tickets and look-back trail", () => {
  it("copies recent activity within the count and age limits", async () => {
    const { server } = createTestServer({
      lookback: { maxEvents: 2, maxAgeMinutes: 10 },
    });
    await server.tixFixRecordLogEvents(ALICE, [
      buildEventInput({ name: "old", occurredAt: "2026-01-10T11:49:59.000Z" }),
      buildEventInput({ name: "one", occurredAt: "2026-01-10T11:57:00.000Z" }),
      buildEventInput({ name: "two", occurredAt: "2026-01-10T11:58:00.000Z" }),
      buildEventInput({
        name: "three",
        occurredAt: "2026-01-10T11:59:00.000Z",
      }),
    ]);
    await server.tixFixRecordLogEvents(BOB, [buildEventInput({ name: "bob" })]);
    const ticket = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    const { trail, history } = await server.tixFixGetTicket(
      SUPPORT,
      ticket.ticketId,
    );
    expect(trail?.map((event) => event.name)).toEqual(["two", "three"]);
    expect(history).toMatchObject([
      { field: "created", nextValue: "user_submitted", actorId: "alice" },
    ]);
  });

  it("includes activity from before login once the identity is linked", async () => {
    const { server } = createTestServer();
    await server.tixFixRecordLogEvents(VISITOR, [
      buildEventInput({ name: "before login" }),
    ]);
    await server.tixFixLinkIdentity(ALICE);
    const ticket = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    const { trail } = await server.tixFixGetTicket(SUPPORT, ticket.ticketId);
    expect(trail?.map((event) => event.name)).toEqual(["before login"]);
  });

  it("keeps the ticket when its trail cannot be stored", async () => {
    const storage = createTixFixMemoryAdapter();
    storage.tixFixInsertTicketTrailEvents = () =>
      Promise.reject(new Error("disk full"));
    const { server, onInternalError } = createTestServer({ storage });
    const ticket = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    expect(await storage.tixFixGetTicket(ticket.ticketId)).not.toBeNull();
    expect(onInternalError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "storage_failure" }),
    );
  });

  it.each([
    [{ title: "", description: "x" }],
    [{ title: "x", description: "   " }],
    [{ title: "x".repeat(301), description: "x" }],
    [{ ...TICKET_INPUT, priority: "enormous" }],
    [{ ...TICKET_INPUT, tags: "billing" }],
    [null],
  ])("rejects invalid input %#", async (input) => {
    const { server } = createTestServer();
    await expect(
      server.tixFixCreateTicket(ALICE, input as typeof TICKET_INPUT),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("honours the submission trigger", async () => {
    const { server } = createTestServer({ triggers: { userSubmitted: false } });
    await expect(
      server.tixFixCreateTicket(ALICE, TICKET_INPUT),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("access control", () => {
  it("hides other users' tickets as not found", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    const attempts = [
      server.tixFixGetTicket(BOB, ticketId),
      server.tixFixUpdateTicket(BOB, ticketId, { status: "closed" }),
      server.tixFixAddComment(BOB, ticketId, { body: "hi" }),
      server.tixFixAddAttachment(BOB, ticketId, {
        fileName: "a",
        contentType: "text/plain",
        sizeBytes: 1,
        url: "/a",
      }),
      // The same browser after logging out must not see Alice's ticket.
      server.tixFixGetTicket(VISITOR, ticketId),
      server.tixFixGetTicket(SUPPORT, "missing"),
    ];
    for (const attempt of attempts) {
      await expect(attempt).rejects.toMatchObject({ code: "not_found" });
    }
    expect((await server.tixFixListTickets(BOB)).tickets).toEqual([]);
    expect((await server.tixFixListTickets(SUPPORT)).tickets).toHaveLength(1);
  });

  it("ignores a reporter filter from a regular user", async () => {
    const { server } = createTestServer();
    await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    const page = await server.tixFixListTickets(BOB, {
      reporterUserId: "alice",
    });
    expect(page.tickets).toEqual([]);
  });

  it("shows users neither internal notes nor staff-only fields", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    await server.tixFixAddComment(SUPPORT, ticketId, {
      body: "Known issue",
      visibility: "internal",
    });
    await server.tixFixAddComment(SUPPORT, ticketId, { body: "Looking now" });
    const forUser = await server.tixFixGetTicket(ALICE, ticketId);
    expect(forUser.comments.map((comment) => comment.body)).toEqual([
      "Looking now",
    ]);
    expect(forUser).not.toHaveProperty("trail");
    expect(forUser).not.toHaveProperty("history");
    expect(forUser.ticket).not.toHaveProperty("affectedUserIds");
    expect(forUser.ticket).not.toHaveProperty("fingerprint");
    expect(
      (await server.tixFixGetTicket(SUPPORT, ticketId)).comments,
    ).toHaveLength(2);
    await expect(
      server.tixFixAddComment(ALICE, ticketId, {
        body: "x",
        visibility: "internal",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lets users close and reopen, and nothing else", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    await server.tixFixUpdateTicket(ALICE, ticketId, { status: "closed" });
    await server.tixFixUpdateTicket(ALICE, ticketId, { status: "reopened" });
    for (const changes of [
      { status: "resolved" as const },
      { priority: "urgent" as const },
      { status: "closed" as const, assigneeId: "alice" },
    ]) {
      await expect(
        server.tixFixUpdateTicket(ALICE, ticketId, changes),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});

describe("ticket updates", () => {
  it("records history and emits events only for real changes", async () => {
    const { server } = createTestServer();
    const onUpdated = vi.fn();
    const onStatusChanged = vi.fn();
    server.tixFixOn("ticketUpdated", onUpdated);
    server.tixFixOn("ticketStatusChanged", onStatusChanged);
    const { ticketId } = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    await server.tixFixUpdateTicket(SUPPORT, ticketId, {
      priority: "normal",
      assigneeId: "dana",
    });
    await server.tixFixUpdateTicket(SUPPORT, ticketId, { priority: "normal" });
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onStatusChanged).not.toHaveBeenCalled();
    const { history } = await server.tixFixGetTicket(SUPPORT, ticketId);
    expect(history?.slice(1)).toMatchObject([
      { field: "assigneeId", previousValue: null, nextValue: "dana" },
    ]);
  });

  it("rejects impossible transitions, unknown fields and unsafe URLs", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    for (const changes of [
      { status: "reopened" },
      { statuss: "closed" },
      { toString: "x" },
      { externalIssueUrl: "javascript:alert(1)" },
    ]) {
      await expect(
        server.tixFixUpdateTicket(SUPPORT, ticketId, changes as object),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(
      server.tixFixAddAttachment(ALICE, ticketId, {
        fileName: "a",
        contentType: "text/html",
        sizeBytes: 1,
        url: "//evil.example.com",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("contains a failing listener and supports unsubscribing", async () => {
    const { server, onInternalError } = createTestServer();
    const failure = new Error("listener broke");
    const unsubscribe = server.tixFixOn("ticketCreated", () => {
      throw failure;
    });
    await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    unsubscribe();
    await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    expect(onInternalError).toHaveBeenCalledExactlyOnceWith(failure);
  });
});

describe("error tickets", () => {
  const failAt = (id: number) => new TypeError(`Order ${id} is missing`);
  const captureSame = (
    server: ReturnType<typeof createTestServer>["server"],
    userId: string,
  ) => server.tixFixCaptureServerError(failAt(userId.length), { userId });

  it("groups repeats and records each affected user once", async () => {
    const { server } = createTestServer();
    const onRecurred = vi.fn();
    server.tixFixOn("ticketRecurred", onRecurred);
    const first = await captureSame(server, "alice");
    const second = await captureSame(server, "bob");
    await captureSame(server, "bob");
    expect(first.grouped).toBe(false);
    expect(second).toEqual({ ticketId: first.ticketId, grouped: true });
    expect(onRecurred).toHaveBeenCalledTimes(2);
    const { tickets } = await server.tixFixListTickets(SUPPORT);
    expect(tickets).toMatchObject([
      { occurrenceCount: 3, affectedUserIds: ["alice", "bob"] },
    ]);
  });

  it("opens one ticket when identical errors arrive together", async () => {
    const { server } = createTestServer();
    const results = await Promise.all(
      ["alice", "bob", "carol"].map((userId) => captureSame(server, userId)),
    );
    expect(results.filter((result) => !result.grouped)).toHaveLength(1);
    const { tickets } = await server.tixFixListTickets(SUPPORT);
    expect(tickets).toMatchObject([{ occurrenceCount: 3 }]);
  });

  it("opens a new ticket after a fix and blocks reopening the old one", async () => {
    const { server } = createTestServer();
    const first = await captureSame(server, "alice");
    const firstId = first.ticketId ?? "";
    await server.tixFixUpdateTicket(SUPPORT, firstId, { status: "resolved" });
    const second = await captureSame(server, "alice");
    expect(second.grouped).toBe(false);
    expect(second.ticketId).not.toBe(firstId);
    await expect(
      server.tixFixUpdateTicket(SUPPORT, firstId, { status: "reopened" }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("logs the error but opens no ticket when the trigger is off", async () => {
    const { server, storage } = createTestServer({
      triggers: { serverError: false },
    });
    expect(await captureSame(server, "alice")).toEqual({
      ticketId: null,
      grouped: false,
    });
    const events = await storage.tixFixListLogEvents({
      scope: { userId: "alice", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(events).toMatchObject([{ kind: "server_error", name: "TypeError" }]);
  });

  it("never rejects, even when storage is down", async () => {
    const storage = createTixFixMemoryAdapter();
    storage.tixFixRecordTicketOccurrence = () =>
      Promise.reject(new Error("offline"));
    const { server, onInternalError } = createTestServer({ storage });
    expect(await server.tixFixCaptureServerError("boom")).toEqual({
      ticketId: null,
      grouped: false,
    });
    expect(onInternalError).toHaveBeenCalledOnce();
  });
});

describe("privacy, retention and user data", () => {
  it("redacts events, then applies the host's scrubber", async () => {
    const { server, storage } = createTestServer({
      redact: (event) =>
        event.name === "secret" ? null : { ...event, name: `x-${event.name}` },
    });
    const stored = await server.tixFixRecordLogEvents(ALICE, [
      buildEventInput({ name: "login", data: { password: "hunter2" } }),
      buildEventInput({ name: "secret" }),
    ]);
    expect(stored).toBe(1);
    const events = await storage.tixFixListLogEvents({
      scope: { userId: "alice", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(events).toMatchObject([
      { name: "x-login", data: { password: TIXFIX_REDACTED_VALUE } },
    ]);
  });

  it("purges expired logs and can keep them forever", async () => {
    const { server } = createTestServer({ retention: { logDays: 1 } });
    await server.tixFixRecordLogEvents(ALICE, [
      buildEventInput({ occurredAt: "2026-01-09T11:59:59.999Z" }),
      buildEventInput({ occurredAt: "2026-01-09T12:00:00.000Z" }),
    ]);
    expect(await server.tixFixPurgeExpiredLogs()).toBe(1);
    const forever = createTestServer({ retention: { logDays: null } });
    expect(await forever.server.tixFixPurgeExpiredLogs()).toBe(0);
  });

  it("clamps future timestamps and rejects unidentified events", async () => {
    const { server, storage } = createTestServer();
    await server.tixFixRecordLogEvents(ALICE, [
      buildEventInput({ occurredAt: "2030-01-01T00:00:00.000Z" }),
    ]);
    const [event] = await storage.tixFixListLogEvents({
      scope: { userId: "alice", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(event?.occurredAt).toBe(TEST_NOW);
    await expect(
      server.tixFixRecordLogEvents(TIXFIX_SYSTEM_CALLER, [buildEventInput()]),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("refuses to link an anonymous ID owned by someone else", async () => {
    const { server } = createTestServer();
    await server.tixFixLinkIdentity(ALICE);
    await expect(
      server.tixFixLinkIdentity({ ...BOB, anonymousId: ALICE.anonymousId }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(server.tixFixLinkIdentity(VISITOR)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("exports and erases everything about one user", async () => {
    const { server } = createTestServer();
    await server.tixFixRecordLogEvents(VISITOR, [buildEventInput()]);
    await server.tixFixLinkIdentity(ALICE);
    const own = await server.tixFixCreateTicket(ALICE, TICKET_INPUT);
    await server.tixFixAddComment(SUPPORT, own.ticketId, {
      body: "note",
      visibility: "internal",
    });
    await server.tixFixCaptureServerError("boom", { userId: "bob" });
    await server.tixFixCaptureServerError("boom", { userId: "alice" });

    const exported = await server.tixFixExportUserData("alice");
    expect(exported.anonymousIds).toEqual(["anonymous-alice"]);
    expect(exported.logEvents).toHaveLength(2);
    expect(exported.tickets).toHaveLength(1);
    expect(exported.tickets[0]?.comments).toEqual([]);
    expect(exported.tickets[0]?.trail).toHaveLength(1);

    expect(await server.tixFixDeleteUserData("alice")).toEqual({
      deletedLogEvents: 2,
      deletedTickets: 1,
    });
    const { tickets } = await server.tixFixListTickets(SUPPORT);
    expect(tickets).toHaveLength(1);
    expect((tickets as TixFixTicket[])[0]?.affectedUserIds).toEqual(["bob"]);
    expect((await server.tixFixExportUserData("alice")).logEvents).toEqual([]);
  });
});

describe("listing", () => {
  it("pages through every ticket exactly once", async () => {
    const { server } = createTestServer();
    for (const title of ["a", "b", "c", "d", "e"]) {
      await server.tixFixCreateTicket(ALICE, { ...TICKET_INPUT, title });
    }
    const titles: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await server.tixFixListTickets(SUPPORT, {
        pageSize: 2,
        ...(cursor && { cursor }),
      });
      titles.push(...page.tickets.map((ticket) => ticket.title));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(titles.sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it.each([{ pageSize: 0 }, { pageSize: 101 }, { cursor: "nonsense" }])(
    "rejects %j",
    async (filter) => {
      const { server } = createTestServer();
      await expect(
        server.tixFixListTickets(SUPPORT, filter),
      ).rejects.toMatchObject({ code: "invalid_input" });
    },
  );
});
