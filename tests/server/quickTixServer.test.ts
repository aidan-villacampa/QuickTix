import { describe, expect, it, vi } from "vitest";

import { createQuickTixMemoryAdapter } from "../../src/adapters/memory";
import { QUICKTIX_SYSTEM_CALLER } from "../../src/server";
import { QUICKTIX_REDACTED_VALUE } from "../../src/shared/quickTixConstants";
import type { QuickTixTicket } from "../../src/shared/quickTixTypes";
import {
  ALICE,
  BOB,
  buildEventInput,
  createTestServer,
  SUPPORT,
  TEST_NOW,
  VISITOR,
} from "./quickTixServerTestKit";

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
    await server.quickTixRecordLogEvents(ALICE, [
      buildEventInput({ name: "old", occurredAt: "2026-01-10T11:49:59.000Z" }),
      buildEventInput({ name: "one", occurredAt: "2026-01-10T11:57:00.000Z" }),
      buildEventInput({ name: "two", occurredAt: "2026-01-10T11:58:00.000Z" }),
      buildEventInput({
        name: "three",
        occurredAt: "2026-01-10T11:59:00.000Z",
      }),
    ]);
    await server.quickTixRecordLogEvents(BOB, [
      buildEventInput({ name: "bob" }),
    ]);
    const ticket = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const { trail, history } = await server.quickTixGetTicket(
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
    await server.quickTixRecordLogEvents(VISITOR, [
      buildEventInput({ name: "before login" }),
    ]);
    await server.quickTixLinkIdentity(ALICE);
    const ticket = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const { trail } = await server.quickTixGetTicket(SUPPORT, ticket.ticketId);
    expect(trail?.map((event) => event.name)).toEqual(["before login"]);
  });

  it("keeps the ticket when its trail cannot be stored", async () => {
    const storage = createQuickTixMemoryAdapter();
    storage.quickTixInsertTicketTrailEvents = () =>
      Promise.reject(new Error("disk full"));
    const { server, onInternalError } = createTestServer({ storage });
    const ticket = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    expect(await storage.quickTixGetTicket(ticket.ticketId)).not.toBeNull();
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
      server.quickTixCreateTicket(ALICE, input as typeof TICKET_INPUT),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("keeps the trail when the first history entry cannot be stored", async () => {
    const storage = createQuickTixMemoryAdapter();
    storage.quickTixInsertTicketHistoryEntries = () =>
      Promise.reject(new Error("disk full"));
    const { server, onInternalError } = createTestServer({ storage });
    await server.quickTixRecordLogEvents(ALICE, [
      buildEventInput({ name: "clicked" }),
    ]);
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const { trail } = await server.quickTixGetTicket(SUPPORT, ticketId);
    expect(trail).toHaveLength(1);
    expect(onInternalError).toHaveBeenCalledOnce();
  });

  it("honours the submission trigger", async () => {
    const { server } = createTestServer({ triggers: { userSubmitted: false } });
    await expect(
      server.quickTixCreateTicket(ALICE, TICKET_INPUT),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("ticket ownership", () => {
  const unidentified = { ...VISITOR, anonymousId: null };

  it("rejects a ticket that nobody could read back", async () => {
    const { server, storage } = createTestServer();
    await expect(
      server.quickTixCreateTicket(unidentified, TICKET_INPUT),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(await storage.quickTixListTickets({ limit: 1 })).toEqual([]);
  });

  it.each([ALICE, VISITOR])("lets %j read what they submit", async (caller) => {
    const { server } = createTestServer();
    const { ticketId } = await server.quickTixCreateTicket(
      caller,
      TICKET_INPUT,
    );
    const { ticket } = await server.quickTixGetTicket(caller, ticketId);
    expect(ticket.ticketId).toBe(ticketId);
  });

  it("still accepts tickets and errors from systems", async () => {
    const { server } = createTestServer();
    const ticket = await server.quickTixCreateTicket(
      QUICKTIX_SYSTEM_CALLER,
      TICKET_INPUT,
    );
    expect(ticket.reporterUserId).toBeNull();
    const report = await server.quickTixCaptureServerError(new Error("boom"));
    expect(report.ticketId).not.toBeNull();
  });
});

describe("access control", () => {
  it("hides other users' tickets as not found", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const attempts = [
      server.quickTixGetTicket(BOB, ticketId),
      server.quickTixUpdateTicket(BOB, ticketId, { status: "closed" }),
      server.quickTixAddComment(BOB, ticketId, { body: "hi" }),
      server.quickTixAddAttachment(BOB, ticketId, {
        fileName: "a",
        contentType: "text/plain",
        sizeBytes: 1,
        url: "/a",
      }),
      // The same browser after logging out must not see Alice's ticket.
      server.quickTixGetTicket(VISITOR, ticketId),
      server.quickTixGetTicket(SUPPORT, "missing"),
    ];
    for (const attempt of attempts) {
      await expect(attempt).rejects.toMatchObject({ code: "not_found" });
    }
    expect((await server.quickTixListTickets(BOB)).tickets).toEqual([]);
    expect((await server.quickTixListTickets(SUPPORT)).tickets).toHaveLength(1);
  });

  it("ignores a reporter filter from a regular user", async () => {
    const { server } = createTestServer();
    await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const page = await server.quickTixListTickets(BOB, {
      reporterUserId: "alice",
    });
    expect(page.tickets).toEqual([]);
  });

  it("shows users neither internal notes nor staff-only fields", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    await server.quickTixAddComment(SUPPORT, ticketId, {
      body: "Known issue",
      visibility: "internal",
    });
    await server.quickTixAddComment(SUPPORT, ticketId, { body: "Looking now" });
    const forUser = await server.quickTixGetTicket(ALICE, ticketId);
    expect(forUser.comments.map((comment) => comment.body)).toEqual([
      "Looking now",
    ]);
    expect(forUser).not.toHaveProperty("trail");
    expect(forUser).not.toHaveProperty("history");
    expect(forUser.ticket).not.toHaveProperty("affectedUserIds");
    expect(forUser.ticket).not.toHaveProperty("fingerprint");
    expect(
      (await server.quickTixGetTicket(SUPPORT, ticketId)).comments,
    ).toHaveLength(2);
    await expect(
      server.quickTixAddComment(ALICE, ticketId, {
        body: "x",
        visibility: "internal",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lets users close and reopen, and nothing else", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    await server.quickTixUpdateTicket(ALICE, ticketId, { status: "closed" });
    await server.quickTixUpdateTicket(ALICE, ticketId, { status: "reopened" });
    for (const changes of [
      { status: "resolved" as const },
      { priority: "urgent" as const },
      { status: "closed" as const, assigneeId: "alice" },
    ]) {
      await expect(
        server.quickTixUpdateTicket(ALICE, ticketId, changes),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});

describe("ticket updates", () => {
  it("records history and emits events only for real changes", async () => {
    const { server } = createTestServer();
    const onUpdated = vi.fn();
    const onStatusChanged = vi.fn();
    server.quickTixOn("ticketUpdated", onUpdated);
    server.quickTixOn("ticketStatusChanged", onStatusChanged);
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    await server.quickTixUpdateTicket(SUPPORT, ticketId, {
      priority: "normal",
      assigneeId: "dana",
    });
    await server.quickTixUpdateTicket(SUPPORT, ticketId, {
      priority: "normal",
    });
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onStatusChanged).not.toHaveBeenCalled();
    const { history } = await server.quickTixGetTicket(SUPPORT, ticketId);
    expect(history?.slice(1)).toMatchObject([
      { field: "assigneeId", previousValue: null, nextValue: "dana" },
    ]);
  });

  it("rejects impossible transitions, unknown fields and unsafe URLs", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    for (const changes of [
      { status: "reopened" },
      { statuss: "closed" },
      { toString: "x" },
      { externalIssueUrl: "javascript:alert(1)" },
    ]) {
      await expect(
        server.quickTixUpdateTicket(SUPPORT, ticketId, changes as object),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(
      server.quickTixAddAttachment(ALICE, ticketId, {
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
    const unsubscribe = server.quickTixOn("ticketCreated", () => {
      throw failure;
    });
    await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    unsubscribe();
    await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    expect(onInternalError).toHaveBeenCalledExactlyOnceWith(failure);
  });
});

describe("simultaneous ticket updates", () => {
  const CLOSE = { status: "closed" } as const;

  it("lets only one of two conflicting transitions through", async () => {
    const { server } = createTestServer();
    const onUpdated = vi.fn();
    server.quickTixOn("ticketUpdated", onUpdated);
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const results = await Promise.allSettled([
      server.quickTixUpdateTicket(SUPPORT, ticketId, CLOSE),
      server.quickTixUpdateTicket(SUPPORT, ticketId, { status: "resolved" }),
    ]);
    expect(results).toMatchObject([
      { status: "fulfilled" },
      { status: "rejected", reason: { code: "invalid_input" } },
    ]);
    const { ticket, history } = await server.quickTixGetTicket(
      SUPPORT,
      ticketId,
    );
    expect(ticket.status).toBe("closed");
    expect(history).toMatchObject([
      { field: "created" },
      { field: "status", previousValue: "open", nextValue: "closed" },
    ]);
    expect(onUpdated).toHaveBeenCalledOnce();
  });

  it("records the value that each update really replaced", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    await Promise.all(
      (["low", "high", "urgent"] as const).map((priority) =>
        server.quickTixUpdateTicket(SUPPORT, ticketId, { priority }),
      ),
    );
    const { ticket, history } = await server.quickTixGetTicket(
      SUPPORT,
      ticketId,
    );
    const changes = history?.filter((entry) => entry.field === "priority");
    expect(changes).toHaveLength(3);
    let replaced: unknown = "normal";
    for (const { previousValue, nextValue } of changes ?? []) {
      expect(previousValue).toBe(replaced);
      replaced = nextValue;
    }
    expect(ticket.priority).toBe(replaced);
  });

  it("emits nothing when a change cannot be stored", async () => {
    const storage = createQuickTixMemoryAdapter();
    const { server } = createTestServer({ storage });
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const fail = () => Promise.reject(new Error("disk full"));
    storage.quickTixUpdateTicket = fail;
    storage.quickTixInsertTicketComment = fail;
    const listener = vi.fn();
    server.quickTixOn("ticketUpdated", listener);
    server.quickTixOn("ticketCommentAdded", listener);
    for (const request of [
      server.quickTixUpdateTicket(SUPPORT, ticketId, CLOSE),
      server.quickTixAddComment(ALICE, ticketId, { body: "Hello" }),
    ]) {
      await expect(request).rejects.toMatchObject({ code: "storage_failure" });
    }
    expect(listener).not.toHaveBeenCalled();
  });

  it("gives up with a conflict when the ticket never settles", async () => {
    const storage = createQuickTixMemoryAdapter();
    storage.quickTixUpdateTicket = () => Promise.resolve("stale");
    const { server } = createTestServer({ storage });
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    await expect(
      server.quickTixUpdateTicket(SUPPORT, ticketId, CLOSE),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("repeated comments and attachments", () => {
  const comment = { commentId: "comment-1", body: "Any news?" };
  const attachment = {
    attachmentId: "attachment-1",
    fileName: "screen.png",
    url: "https://files.example/screen.png",
    contentType: "image/png",
    sizeBytes: 10,
  };

  it("stores one record and emits one event", async () => {
    const { server } = createTestServer();
    const onAdded = vi.fn();
    server.quickTixOn("ticketCommentAdded", onAdded);
    server.quickTixOn("ticketAttachmentAdded", onAdded);
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const addComment = () =>
      server.quickTixAddComment(ALICE, ticketId, comment);
    const addAttachment = () =>
      server.quickTixAddAttachment(ALICE, ticketId, attachment);
    expect(await addComment()).toEqual(await addComment());
    expect(await addAttachment()).toEqual(await addAttachment());
    const details = await server.quickTixGetTicket(SUPPORT, ticketId);
    expect(details.comments).toHaveLength(1);
    expect(details.attachments).toHaveLength(1);
    expect(details.history).toHaveLength(3);
    expect(onAdded).toHaveBeenCalledTimes(2);
  });

  it("refuses an ID that belongs to something else", async () => {
    const { server } = createTestServer();
    const first = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const second = await server.quickTixCreateTicket(BOB, TICKET_INPUT);
    await server.quickTixAddComment(ALICE, first.ticketId, comment);
    const conflicting = [
      server.quickTixAddComment(BOB, second.ticketId, comment),
      server.quickTixAddComment(SUPPORT, first.ticketId, comment),
      server.quickTixAddComment(ALICE, first.ticketId, {
        ...comment,
        body: "Something else",
      }),
    ];
    for (const request of conflicting) {
      await expect(request).rejects.toMatchObject({ code: "conflict" });
    }
  });

  it("reports a ticket that was deleted in the meantime", async () => {
    const storage = createQuickTixMemoryAdapter();
    storage.quickTixInsertTicketComment = () => Promise.resolve("missing");
    const { server } = createTestServer({ storage });
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    await expect(
      server.quickTixAddComment(ALICE, ticketId, comment),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("error tickets", () => {
  const failAt = (id: number) => new TypeError(`Order ${id} is missing`);
  const captureSame = (
    server: ReturnType<typeof createTestServer>["server"],
    userId: string,
  ) => server.quickTixCaptureServerError(failAt(userId.length), { userId });

  it("groups repeats and records each affected user once", async () => {
    const { server } = createTestServer();
    const onRecurred = vi.fn();
    server.quickTixOn("ticketRecurred", onRecurred);
    const first = await captureSame(server, "alice");
    const second = await captureSame(server, "bob");
    await captureSame(server, "bob");
    expect(first.grouped).toBe(false);
    expect(second).toEqual({ ticketId: first.ticketId, grouped: true });
    expect(onRecurred).toHaveBeenCalledTimes(2);
    const { tickets } = await server.quickTixListTickets(SUPPORT);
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
    const { tickets } = await server.quickTixListTickets(SUPPORT);
    expect(tickets).toMatchObject([{ occurrenceCount: 3 }]);
  });

  it("opens a new ticket after a fix and blocks reopening the old one", async () => {
    const { server } = createTestServer();
    const first = await captureSame(server, "alice");
    const firstId = first.ticketId ?? "";
    await server.quickTixUpdateTicket(SUPPORT, firstId, { status: "resolved" });
    const second = await captureSame(server, "alice");
    expect(second.grouped).toBe(false);
    expect(second.ticketId).not.toBe(firstId);
    await expect(
      server.quickTixUpdateTicket(SUPPORT, firstId, { status: "reopened" }),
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
    const events = await storage.quickTixListLogEvents({
      scope: { userId: "alice", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(events).toMatchObject([{ kind: "server_error", name: "TypeError" }]);
  });

  it("never rejects, even when storage is down", async () => {
    const storage = createQuickTixMemoryAdapter();
    storage.quickTixRecordTicketOccurrence = () =>
      Promise.reject(new Error("offline"));
    const { server, onInternalError } = createTestServer({ storage });
    expect(await server.quickTixCaptureServerError("boom")).toEqual({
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
    const stored = await server.quickTixRecordLogEvents(ALICE, [
      buildEventInput({ name: "login", data: { password: "hunter2" } }),
      buildEventInput({ name: "secret" }),
    ]);
    expect(stored).toBe(1);
    const events = await storage.quickTixListLogEvents({
      scope: { userId: "alice", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(events).toMatchObject([
      { name: "x-login", data: { password: QUICKTIX_REDACTED_VALUE } },
    ]);
  });

  it("redacts free text in every ticket field, on creation and later", async () => {
    const { server, storage } = createTestServer();
    const secret = "token=s3cr3t";
    const { ticketId } = await server.quickTixCreateTicket(ALICE, {
      title: secret,
      description: secret,
      category: secret,
      tags: [secret],
      environment: { note: secret },
    });
    await server.quickTixUpdateTicket(SUPPORT, ticketId, {
      title: `Again ${secret}`,
      category: `Again ${secret}`,
      tags: [`again ${secret}`],
    });
    await server.quickTixAddComment(ALICE, ticketId, { body: secret });
    await server.quickTixAddAttachment(ALICE, ticketId, {
      fileName: secret,
      contentType: "text/plain",
      sizeBytes: 1,
      url: "/a",
    });
    const details = await server.quickTixGetTicket(SUPPORT, ticketId);
    const stored = await storage.quickTixGetTicket(ticketId);
    expect(JSON.stringify([details, stored])).not.toContain("s3cr3t");
  });

  it("applies the host's text redaction everywhere but to identities", async () => {
    const { server } = createTestServer({
      redactText: (text) => text.replaceAll("alice", "[NAME]"),
    });
    const { ticketId } = await server.quickTixCreateTicket(ALICE, {
      title: "alice cannot pay",
      description: "alice, token=s3cr3t",
      environment: { page: "/alice" },
    });
    const { ticket } = await server.quickTixGetTicket(SUPPORT, ticketId);
    expect(ticket).toMatchObject({
      title: "[NAME] cannot pay",
      description: `[NAME], token=${QUICKTIX_REDACTED_VALUE}`,
      environment: { page: "/[NAME]" },
      reporterUserId: "alice",
    });
    await server.quickTixCaptureServerError(new Error("alice failed"));
    const [newest] = (await server.quickTixListTickets(SUPPORT)).tickets.filter(
      ({ origin }) => origin === "server_error",
    );
    expect(newest?.title).toBe("Error: [NAME] failed");
  });

  it("purges expired logs and can keep them forever", async () => {
    const { server } = createTestServer({ retention: { logDays: 1 } });
    await server.quickTixRecordLogEvents(ALICE, [
      buildEventInput({ occurredAt: "2026-01-09T11:59:59.999Z" }),
      buildEventInput({ occurredAt: "2026-01-09T12:00:00.000Z" }),
    ]);
    expect(await server.quickTixPurgeExpiredLogs()).toBe(1);
    const forever = createTestServer({ retention: { logDays: null } });
    expect(await forever.server.quickTixPurgeExpiredLogs()).toBe(0);
  });

  it("clamps future timestamps and rejects unidentified events", async () => {
    const { server, storage } = createTestServer();
    await server.quickTixRecordLogEvents(ALICE, [
      buildEventInput({ occurredAt: "2030-01-01T00:00:00.000Z" }),
    ]);
    const [event] = await storage.quickTixListLogEvents({
      scope: { userId: "alice", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(event?.occurredAt).toBe(TEST_NOW);
    await expect(
      server.quickTixRecordLogEvents(QUICKTIX_SYSTEM_CALLER, [
        buildEventInput(),
      ]),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("refuses to link an anonymous ID owned by someone else", async () => {
    const { server } = createTestServer();
    await server.quickTixLinkIdentity(ALICE);
    await expect(
      server.quickTixLinkIdentity({ ...BOB, anonymousId: ALICE.anonymousId }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(server.quickTixLinkIdentity(VISITOR)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("exports and erases everything about one user", async () => {
    const { server } = createTestServer();
    await server.quickTixRecordLogEvents(VISITOR, [buildEventInput()]);
    await server.quickTixLinkIdentity(ALICE);
    const own = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    await server.quickTixAddComment(SUPPORT, own.ticketId, {
      body: "note",
      visibility: "internal",
    });
    await server.quickTixCaptureServerError("boom", { userId: "bob" });
    await server.quickTixCaptureServerError("boom", { userId: "alice" });

    const exported = await server.quickTixExportUserData("alice");
    expect(exported.anonymousIds).toEqual(["anonymous-alice"]);
    expect(exported.logEvents).toHaveLength(2);
    expect(exported.tickets).toHaveLength(1);
    expect(exported.tickets[0]?.comments).toEqual([]);
    expect(exported.tickets[0]?.trail).toHaveLength(1);

    expect(await server.quickTixDeleteUserData("alice")).toEqual({
      deletedLogEvents: 2,
      deletedTickets: 1,
    });
    const { tickets } = await server.quickTixListTickets(SUPPORT);
    expect(tickets).toHaveLength(1);
    expect((tickets as QuickTixTicket[])[0]?.affectedUserIds).toEqual(["bob"]);
    expect((await server.quickTixExportUserData("alice")).logEvents).toEqual(
      [],
    );
  });
});

describe("anonymous IDs after login", () => {
  it("stop giving access to a logged-out holder", async () => {
    const { server } = createTestServer();
    const { ticketId } = await server.quickTixCreateTicket(
      VISITOR,
      TICKET_INPUT,
    );
    await server.quickTixGetTicket(VISITOR, ticketId);
    await server.quickTixLinkIdentity(ALICE);

    await expect(
      server.quickTixGetTicket(VISITOR, ticketId),
    ).rejects.toMatchObject({ code: "not_found" });
    expect((await server.quickTixListTickets(VISITOR)).tickets).toEqual([]);
    const { ticket } = await server.quickTixGetTicket(ALICE, ticketId);
    expect(ticket.ticketId).toBe(ticketId);
  });
});

describe("listing", () => {
  it("pages through every ticket exactly once", async () => {
    const { server } = createTestServer();
    for (const title of ["a", "b", "c", "d", "e"]) {
      await server.quickTixCreateTicket(ALICE, { ...TICKET_INPUT, title });
    }
    const titles: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await server.quickTixListTickets(SUPPORT, {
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
        server.quickTixListTickets(SUPPORT, filter),
      ).rejects.toMatchObject({ code: "invalid_input" });
    },
  );
});
