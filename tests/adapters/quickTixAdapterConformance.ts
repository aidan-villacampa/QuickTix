import { beforeEach, describe, expect, it } from "vitest";

import type {
  QuickTixStorageAdapter,
  QuickTixTicketUpdate,
} from "../../src/adapters/QuickTixStorageAdapter";
import type {
  QuickTixLogEvent,
  QuickTixTicket,
  QuickTixTicketHistoryEntry,
} from "../../src/shared/quickTixTypes";

const FIRST_TIME = "2026-01-01T10:00:00.000Z";
const SECOND_TIME = "2026-01-01T10:00:00.123Z";
const THIRD_TIME = "2026-01-01T11:00:00.000Z";

export function buildTestLogEvent(
  overrides: Partial<QuickTixLogEvent> = {},
): QuickTixLogEvent {
  return {
    eventId: "event-1",
    sessionId: "session-1",
    kind: "custom",
    name: "checkout_started",
    data: { cartSize: 3, nested: { list: [1, "two", null] } },
    occurredAt: FIRST_TIME,
    userId: "user-1",
    anonymousId: null,
    ...overrides,
  };
}

export function buildTestTicket(
  overrides: Partial<QuickTixTicket> = {},
): QuickTixTicket {
  return {
    ticketId: "ticket-1",
    title: "Checkout 'fails' — 100%",
    description: 'Line one\nLine "two" \\ ünïcode',
    status: "open",
    priority: "normal",
    severity: "major",
    origin: "client_error",
    reporterUserId: "user-1",
    reporterAnonymousId: null,
    assigneeId: null,
    category: null,
    tags: [],
    fingerprint: null,
    openFingerprint: null,
    occurrenceCount: 1,
    affectedUserIds: [],
    environment: { browser: "Test" },
    externalIssueUrl: null,
    createdAt: FIRST_TIME,
    updatedAt: FIRST_TIME,
    lastOccurredAt: FIRST_TIME,
    ...overrides,
  };
}

export function buildTestHistoryEntry(
  overrides: Partial<QuickTixTicketHistoryEntry> = {},
): QuickTixTicketHistoryEntry {
  return {
    historyId: "history-1",
    ticketId: "ticket-1",
    actorId: "developer-1",
    actorRole: "developer",
    field: "tags",
    previousValue: null,
    nextValue: ["billing"],
    createdAt: FIRST_TIME,
    ...overrides,
  };
}

export function buildTestUpdate(
  overrides: Partial<QuickTixTicketUpdate> = {},
): QuickTixTicketUpdate {
  return {
    ticketId: "ticket-1",
    expected: {},
    changes: {},
    historyEntries: [],
    ...overrides,
  };
}

/** Every storage adapter must pass this suite against an empty database. */
export function describeQuickTixAdapterConformance(
  adapterName: string,
  createEmptyAdapter: () => Promise<QuickTixStorageAdapter>,
): void {
  describe(`${adapterName} adapter conformance`, () => {
    let adapter: QuickTixStorageAdapter;
    const update = (overrides: Partial<QuickTixTicketUpdate>) =>
      adapter.quickTixUpdateTicket(buildTestUpdate(overrides));
    const listHistoryIds = async () => {
      const entries =
        await adapter.quickTixListTicketHistoryEntries("ticket-1");
      return entries.map((entry) => entry.historyId);
    };

    beforeEach(async () => {
      adapter = await createEmptyAdapter();
    });

    describe("log events", () => {
      const scope = { userId: "user-1", anonymousIds: ["anonymous-1"] };
      const all = { scope, occurredSince: null, limit: null };

      it("round-trips every field and ignores repeated event IDs", async () => {
        const event = buildTestLogEvent({ occurredAt: SECOND_TIME });
        await adapter.quickTixInsertLogEvents([event]);
        await adapter.quickTixInsertLogEvents([
          { ...event, name: "retried" },
          buildTestLogEvent({ eventId: "event-2" }),
        ]);
        const stored = await adapter.quickTixListLogEvents(all);
        expect(stored).toEqual([
          event,
          buildTestLogEvent({ eventId: "event-2" }),
        ]);
      });

      it("accepts an empty batch", async () => {
        await adapter.quickTixInsertLogEvents([]);
        expect(await adapter.quickTixListLogEvents(all)).toEqual([]);
      });

      it("matches user and anonymous events without leaking others", async () => {
        await adapter.quickTixInsertLogEvents([
          buildTestLogEvent({ eventId: "own" }),
          buildTestLogEvent({
            eventId: "before-login",
            userId: null,
            anonymousId: "anonymous-1",
          }),
          buildTestLogEvent({ eventId: "other", userId: "user-2" }),
          buildTestLogEvent({
            eventId: "other-user-same-device",
            userId: "user-2",
            anonymousId: "anonymous-1",
          }),
          buildTestLogEvent({
            eventId: "unidentified",
            userId: null,
            anonymousId: null,
          }),
        ]);
        const listIds = async (
          userId: string | null,
          anonymousIds: string[],
        ) => {
          const events = await adapter.quickTixListLogEvents({
            ...all,
            scope: { userId, anonymousIds },
          });
          return events.map((event) => event.eventId);
        };
        expect(await listIds("user-1", ["anonymous-1"])).toEqual([
          "own",
          "before-login",
        ]);
        expect(await listIds(null, ["anonymous-1"])).toEqual(["before-login"]);
        expect(await listIds("user-1", [])).toEqual(["own"]);
        expect(await listIds(null, [])).toEqual([]);
      });

      it("applies the lower bound inclusively and keeps the newest", async () => {
        await adapter.quickTixInsertLogEvents([
          buildTestLogEvent({ eventId: "a", occurredAt: FIRST_TIME }),
          buildTestLogEvent({ eventId: "b", occurredAt: SECOND_TIME }),
          buildTestLogEvent({ eventId: "c", occurredAt: THIRD_TIME }),
        ]);
        const since = await adapter.quickTixListLogEvents({
          ...all,
          occurredSince: SECOND_TIME,
        });
        expect(since.map((event) => event.eventId)).toEqual(["c", "b"]);
        const limited = await adapter.quickTixListLogEvents({
          ...all,
          limit: 1,
        });
        expect(limited.map((event) => event.eventId)).toEqual(["c"]);
      });

      it("deletes by age and by scope", async () => {
        await adapter.quickTixInsertLogEvents([
          buildTestLogEvent({ eventId: "old", occurredAt: FIRST_TIME }),
          buildTestLogEvent({ eventId: "edge", occurredAt: SECOND_TIME }),
          buildTestLogEvent({
            eventId: "other",
            userId: "user-2",
            occurredAt: THIRD_TIME,
          }),
        ]);
        expect(await adapter.quickTixDeleteLogEventsBefore(SECOND_TIME)).toBe(
          1,
        );
        expect(await adapter.quickTixDeleteLogEventsForScope(scope)).toBe(1);
        expect(await adapter.quickTixDeleteLogEventsForScope(scope)).toBe(0);
        const others = await adapter.quickTixListLogEvents({
          ...all,
          scope: { userId: "user-2", anonymousIds: [] },
        });
        expect(others).toHaveLength(1);
      });
    });

    describe("tickets", () => {
      it("round-trips every field", async () => {
        const ticket = buildTestTicket({
          tags: ["billing", 'quo"te'],
          category: "payments",
          assigneeId: "developer-1",
          fingerprint: "abc",
          openFingerprint: "abc",
          affectedUserIds: ["user-1"],
          externalIssueUrl: "https://example.com/1",
          createdAt: SECOND_TIME,
        });
        expect(await adapter.quickTixInsertTicket(ticket)).toBe("written");
        expect(await adapter.quickTixGetTicket("ticket-1")).toEqual(ticket);
        expect(await adapter.quickTixGetTicket("missing")).toBeNull();
      });

      it("allows one open ticket per fingerprint", async () => {
        const open = { fingerprint: "same", openFingerprint: "same" };
        await adapter.quickTixInsertTicket(buildTestTicket(open));
        const second = buildTestTicket({ ...open, ticketId: "ticket-2" });
        expect(await adapter.quickTixInsertTicket(second)).toBe("conflict");
        expect(await adapter.quickTixGetTicket("ticket-2")).toBeNull();

        await update({ changes: { openFingerprint: null } });
        expect(await adapter.quickTixInsertTicket(second)).toBe("written");
        expect(
          await update({
            changes: { openFingerprint: "same" },
            historyEntries: [buildTestHistoryEntry()],
          }),
        ).toBe("conflict");
        expect(await listHistoryIds()).toEqual([]);
      });

      it("allows many tickets without a fingerprint", async () => {
        await adapter.quickTixInsertTicket(buildTestTicket());
        expect(
          await adapter.quickTixInsertTicket(
            buildTestTicket({ ticketId: "ticket-2" }),
          ),
        ).toBe("written");
      });

      it("updates only the given fields", async () => {
        const ticket = buildTestTicket({ assigneeId: "developer-1" });
        await adapter.quickTixInsertTicket(ticket);
        const changes = {
          status: "in_progress" as const,
          assigneeId: null,
          tags: ["new"],
          affectedUserIds: ["user-9"],
          updatedAt: THIRD_TIME,
        };
        expect(await update({ changes })).toBe("written");
        expect(await adapter.quickTixGetTicket("ticket-1")).toEqual({
          ...ticket,
          ...changes,
        });
        // Repeating the same update must not be mistaken for a missing row.
        expect(await update({ changes })).toBe("written");
        expect(await update({ ticketId: "missing", changes })).toBe("missing");
      });

      it("writes changes and history only if every expected value holds", async () => {
        const current = {
          status: "open" as const,
          assigneeId: null,
          tags: ["a", "b"],
          affectedUserIds: [],
        };
        const ticket = buildTestTicket(current);
        await adapter.quickTixInsertTicket(ticket);
        const attempt = (expected: QuickTixTicketUpdate["expected"]) =>
          update({
            expected: { ...current, ...expected },
            changes: { status: "closed" },
            historyEntries: [buildTestHistoryEntry()],
          });
        for (const outdated of [
          { status: "reopened" as const },
          { assigneeId: "developer-1" },
          { tags: ["a"] },
          { affectedUserIds: ["user-1"] },
        ]) {
          expect(await attempt(outdated)).toBe("stale");
        }
        expect(await adapter.quickTixGetTicket("ticket-1")).toEqual(ticket);
        expect(await listHistoryIds()).toEqual([]);

        expect(await attempt({})).toBe("written");
        expect(await adapter.quickTixGetTicket("ticket-1")).toEqual({
          ...ticket,
          status: "closed",
        });
        expect(await listHistoryIds()).toEqual(["history-1"]);
      });

      it("lets one of several simultaneous updates through", async () => {
        await adapter.quickTixInsertTicket(buildTestTicket());
        const outcomes = await Promise.all(
          ["one", "two", "three"].map((historyId) =>
            update({
              expected: { status: "open" },
              changes: { status: "closed" },
              historyEntries: [buildTestHistoryEntry({ historyId })],
            }),
          ),
        );
        expect(outcomes.sort()).toEqual(["stale", "stale", "written"]);
        expect(await listHistoryIds()).toHaveLength(1);
      });

      it("keeps occurrences that arrive during updates", async () => {
        await adapter.quickTixInsertTicket(
          buildTestTicket({ fingerprint: "same", openFingerprint: "same" }),
        );
        const priorities = ["low", "high", "urgent"] as const;
        await Promise.all(
          priorities.flatMap((priority) => [
            adapter.quickTixRecordTicketOccurrence({
              openFingerprint: "same",
              affectedUserId: priority,
              occurredAt: THIRD_TIME,
            }),
            update({ changes: { priority } }),
          ]),
        );
        const ticket = await adapter.quickTixGetTicket("ticket-1");
        expect(ticket?.occurrenceCount).toBe(1 + priorities.length);
        expect(ticket?.affectedUserIds).toHaveLength(priorities.length);
      });

      it("counts concurrent occurrences without losing any", async () => {
        await adapter.quickTixInsertTicket(
          buildTestTicket({ fingerprint: "same", openFingerprint: "same" }),
        );
        const affectedUserIds = ["user-2", "user-3", "user-2", null];
        await Promise.all(
          affectedUserIds.map((affectedUserId) =>
            adapter.quickTixRecordTicketOccurrence({
              openFingerprint: "same",
              affectedUserId,
              occurredAt: THIRD_TIME,
            }),
          ),
        );
        const ticket = await adapter.quickTixGetTicket("ticket-1");
        expect(ticket).toMatchObject({
          occurrenceCount: 5,
          lastOccurredAt: THIRD_TIME,
          updatedAt: THIRD_TIME,
        });
        expect([...(ticket?.affectedUserIds ?? [])].sort()).toEqual([
          "user-2",
          "user-3",
        ]);
      });

      it("returns the updated ticket, or null for an unknown fingerprint", async () => {
        await adapter.quickTixInsertTicket(
          buildTestTicket({ fingerprint: "same", openFingerprint: "same" }),
        );
        const occurrence = { affectedUserId: "user-2", occurredAt: THIRD_TIME };
        const updated = await adapter.quickTixRecordTicketOccurrence({
          ...occurrence,
          openFingerprint: "same",
        });
        expect(updated).toMatchObject({
          ticketId: "ticket-1",
          occurrenceCount: 2,
          affectedUserIds: ["user-2"],
        });
        expect(
          await adapter.quickTixRecordTicketOccurrence({
            ...occurrence,
            openFingerprint: "unknown",
          }),
        ).toBeNull();
      });

      it("filters and pages newest first, including equal timestamps", async () => {
        await adapter.quickTixInsertTicket(
          buildTestTicket({ ticketId: "a", tags: ["billing"] }),
        );
        await adapter.quickTixInsertTicket(
          buildTestTicket({
            ticketId: "b",
            status: "closed",
            assigneeId: "developer-1",
          }),
        );
        await adapter.quickTixInsertTicket(
          buildTestTicket({
            ticketId: "c",
            createdAt: THIRD_TIME,
            reporterUserId: null,
            reporterAnonymousId: "anonymous-1",
            affectedUserIds: ["user-7"],
            tags: ["billing-old"],
          }),
        );
        const listIds = async (
          query: Partial<Parameters<typeof adapter.quickTixListTickets>[0]>,
        ) => {
          const tickets = await adapter.quickTixListTickets({
            limit: 10,
            ...query,
          });
          return tickets.map((ticket) => ticket.ticketId);
        };
        expect(await listIds({})).toEqual(["c", "b", "a"]);
        expect(await listIds({ limit: 1 })).toEqual(["c"]);
        expect(
          await listIds({ after: { createdAt: FIRST_TIME, ticketId: "b" } }),
        ).toEqual(["a"]);
        expect(await listIds({ statuses: ["closed", "resolved"] })).toEqual([
          "b",
        ]);
        expect(await listIds({ statuses: [] })).toEqual([]);
        expect(await listIds({ assigneeId: "developer-1" })).toEqual(["b"]);
        expect(await listIds({ tag: "billing" })).toEqual(["a"]);
        expect(await listIds({ affectedUserId: "user-7" })).toEqual(["c"]);
        expect(
          await listIds({
            reporterScope: { userId: "user-1", anonymousIds: [] },
          }),
        ).toEqual(["b", "a"]);
        expect(
          await listIds({
            reporterScope: { userId: null, anonymousIds: ["anonymous-1"] },
          }),
        ).toEqual(["c"]);
        expect(
          await listIds({
            reporterScope: { userId: "user-1", anonymousIds: ["anonymous-1"] },
            statuses: ["open"],
          }),
        ).toEqual(["c", "a"]);
      });
    });

    describe("ticket records", () => {
      const comment = (commentId: string, createdAt: string) => ({
        commentId,
        ticketId: "ticket-1",
        authorId: "user-1",
        authorRole: "user" as const,
        body: "Any news?",
        visibility: "public" as const,
        createdAt,
      });
      const attachment = {
        attachmentId: "attachment-1",
        ticketId: "ticket-1",
        fileName: "screen.png",
        contentType: "image/png",
        sizeBytes: 5_000_000_000,
        url: "https://files.example.com/screen.png",
        uploadedById: null,
        createdAt: FIRST_TIME,
      };
      const historyEntry = buildTestHistoryEntry();
      const addComment = (
        added: ReturnType<typeof comment>,
        historyId: string,
      ) =>
        adapter.quickTixInsertTicketComment(
          added,
          buildTestHistoryEntry({ historyId, ticketId: added.ticketId }),
        );
      const addAttachment = (historyId: string) =>
        adapter.quickTixInsertTicketAttachment(
          attachment,
          buildTestHistoryEntry({ historyId }),
        );

      beforeEach(async () => {
        await adapter.quickTixInsertTicket(buildTestTicket());
      });

      it("stores each record type oldest first", async () => {
        const later = comment("comment-2", THIRD_TIME);
        const earlier = comment("comment-1", FIRST_TIME);
        await adapter.quickTixInsertTicketHistoryEntries([historyEntry]);
        await adapter.quickTixInsertTicketHistoryEntries([]);
        expect(await addComment(later, "history-2")).toBe("written");
        expect(await addComment(earlier, "history-3")).toBe("written");
        expect(await addAttachment("history-4")).toBe("written");

        expect(await adapter.quickTixListTicketComments("ticket-1")).toEqual([
          earlier,
          later,
        ]);
        expect(await adapter.quickTixListTicketAttachments("ticket-1")).toEqual(
          [attachment],
        );
        expect(
          await adapter.quickTixListTicketHistoryEntries("ticket-1"),
        ).toEqual(
          ["history-1", "history-2", "history-3", "history-4"].map(
            (historyId) => buildTestHistoryEntry({ historyId }),
          ),
        );
        expect(await adapter.quickTixListTicketComments("missing")).toEqual([]);
      });

      it("refuses a repeated or orphaned record, and its history", async () => {
        const first = comment("comment-1", FIRST_TIME);
        await addComment(first, "history-1");
        await addAttachment("history-2");
        const repeated = { ...first, body: "Changed" };
        expect(await addComment(repeated, "history-3")).toBe("duplicate");
        expect(await addAttachment("history-4")).toBe("duplicate");
        const orphan = {
          ...comment("comment-2", FIRST_TIME),
          ticketId: "gone",
        };
        expect(await addComment(orphan, "history-5")).toBe("missing");
        expect(await adapter.quickTixListTicketComments("ticket-1")).toEqual([
          first,
        ]);
        expect(await adapter.quickTixListTicketComments("gone")).toEqual([]);
        expect(await listHistoryIds()).toEqual(["history-1", "history-2"]);
      });

      it("keeps the trail after the log is purged", async () => {
        const events = [
          buildTestLogEvent({ eventId: "late", occurredAt: SECOND_TIME }),
          buildTestLogEvent({ eventId: "early" }),
        ];
        await adapter.quickTixInsertLogEvents(events);
        await adapter.quickTixInsertTicketTrailEvents("ticket-1", events);
        await adapter.quickTixInsertTicketTrailEvents("ticket-1", []);
        await adapter.quickTixDeleteLogEventsBefore(THIRD_TIME);
        expect(await adapter.quickTixListTicketTrailEvents("ticket-1")).toEqual(
          [events[1], events[0]],
        );
      });

      it("allows one event on several tickets", async () => {
        const event = buildTestLogEvent();
        await adapter.quickTixInsertTicket(
          buildTestTicket({ ticketId: "ticket-2" }),
        );
        await adapter.quickTixInsertTicketTrailEvents("ticket-1", [event]);
        await adapter.quickTixInsertTicketTrailEvents("ticket-2", [event]);
        expect(await adapter.quickTixListTicketTrailEvents("ticket-2")).toEqual(
          [event],
        );
      });

      it("deletes a ticket with everything attached to it", async () => {
        await addComment(comment("comment-1", FIRST_TIME), "history-2");
        await addAttachment("history-3");
        await adapter.quickTixInsertTicketHistoryEntries([historyEntry]);
        await adapter.quickTixInsertTicketTrailEvents("ticket-1", [
          buildTestLogEvent(),
        ]);
        await adapter.quickTixDeleteTicket("ticket-1");
        await adapter.quickTixDeleteTicket("missing");

        const remaining = await Promise.all([
          adapter.quickTixListTicketComments("ticket-1"),
          adapter.quickTixListTicketAttachments("ticket-1"),
          adapter.quickTixListTicketHistoryEntries("ticket-1"),
          adapter.quickTixListTicketTrailEvents("ticket-1"),
        ]);
        expect(await adapter.quickTixGetTicket("ticket-1")).toBeNull();
        expect(remaining.flat()).toEqual([]);
      });
    });

    describe("identity links", () => {
      it("keeps the first link and lists by user", async () => {
        const link = {
          anonymousId: "anonymous-1",
          userId: "user-1",
          linkedAt: FIRST_TIME,
        };
        expect(await adapter.quickTixInsertIdentityLink(link)).toEqual(link);
        expect(
          await adapter.quickTixInsertIdentityLink({
            ...link,
            userId: "user-2",
          }),
        ).toEqual(link);
        expect(await adapter.quickTixGetIdentityLink("anonymous-1")).toEqual(
          link,
        );
        expect(await adapter.quickTixGetIdentityLink("unknown")).toBeNull();
        expect(await adapter.quickTixListLinkedAnonymousIds("user-1")).toEqual([
          "anonymous-1",
        ]);
        expect(await adapter.quickTixListLinkedAnonymousIds("user-2")).toEqual(
          [],
        );
        await adapter.quickTixDeleteIdentityLinksForUser("user-1");
        expect(await adapter.quickTixListLinkedAnonymousIds("user-1")).toEqual(
          [],
        );
      });
    });
  });
}
