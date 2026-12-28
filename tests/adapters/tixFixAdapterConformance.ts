import { beforeEach, describe, expect, it } from "vitest";

import type { TixFixStorageAdapter } from "../../src/adapters/TixFixStorageAdapter";
import type {
  TixFixLogEvent,
  TixFixTicket,
} from "../../src/shared/tixFixTypes";

const FIRST_TIME = "2026-01-01T10:00:00.000Z";
const SECOND_TIME = "2026-01-01T10:00:00.123Z";
const THIRD_TIME = "2026-01-01T11:00:00.000Z";

export function buildTestLogEvent(
  overrides: Partial<TixFixLogEvent> = {},
): TixFixLogEvent {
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
  overrides: Partial<TixFixTicket> = {},
): TixFixTicket {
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

/** Every storage adapter must pass this suite against an empty database. */
export function describeTixFixAdapterConformance(
  adapterName: string,
  createEmptyAdapter: () => Promise<TixFixStorageAdapter>,
): void {
  describe(`${adapterName} adapter conformance`, () => {
    let adapter: TixFixStorageAdapter;

    beforeEach(async () => {
      adapter = await createEmptyAdapter();
    });

    describe("log events", () => {
      const scope = { userId: "user-1", anonymousIds: ["anonymous-1"] };
      const all = { scope, occurredSince: null, limit: null };

      it("round-trips every field and ignores repeated event IDs", async () => {
        const event = buildTestLogEvent({ occurredAt: SECOND_TIME });
        await adapter.tixFixInsertLogEvents([event]);
        await adapter.tixFixInsertLogEvents([
          { ...event, name: "retried" },
          buildTestLogEvent({ eventId: "event-2" }),
        ]);
        const stored = await adapter.tixFixListLogEvents(all);
        expect(stored).toEqual([
          event,
          buildTestLogEvent({ eventId: "event-2" }),
        ]);
      });

      it("accepts an empty batch", async () => {
        await adapter.tixFixInsertLogEvents([]);
        expect(await adapter.tixFixListLogEvents(all)).toEqual([]);
      });

      it("matches user and anonymous events without leaking others", async () => {
        await adapter.tixFixInsertLogEvents([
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
          const events = await adapter.tixFixListLogEvents({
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
        await adapter.tixFixInsertLogEvents([
          buildTestLogEvent({ eventId: "a", occurredAt: FIRST_TIME }),
          buildTestLogEvent({ eventId: "b", occurredAt: SECOND_TIME }),
          buildTestLogEvent({ eventId: "c", occurredAt: THIRD_TIME }),
        ]);
        const since = await adapter.tixFixListLogEvents({
          ...all,
          occurredSince: SECOND_TIME,
        });
        expect(since.map((event) => event.eventId)).toEqual(["c", "b"]);
        const limited = await adapter.tixFixListLogEvents({ ...all, limit: 1 });
        expect(limited.map((event) => event.eventId)).toEqual(["c"]);
      });

      it("deletes by age and by scope", async () => {
        await adapter.tixFixInsertLogEvents([
          buildTestLogEvent({ eventId: "old", occurredAt: FIRST_TIME }),
          buildTestLogEvent({ eventId: "edge", occurredAt: SECOND_TIME }),
          buildTestLogEvent({
            eventId: "other",
            userId: "user-2",
            occurredAt: THIRD_TIME,
          }),
        ]);
        expect(await adapter.tixFixDeleteLogEventsBefore(SECOND_TIME)).toBe(1);
        expect(await adapter.tixFixDeleteLogEventsForScope(scope)).toBe(1);
        expect(await adapter.tixFixDeleteLogEventsForScope(scope)).toBe(0);
        const others = await adapter.tixFixListLogEvents({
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
        expect(await adapter.tixFixInsertTicket(ticket)).toBe("written");
        expect(await adapter.tixFixGetTicket("ticket-1")).toEqual(ticket);
        expect(await adapter.tixFixGetTicket("missing")).toBeNull();
      });

      it("allows one open ticket per fingerprint", async () => {
        const open = { fingerprint: "same", openFingerprint: "same" };
        await adapter.tixFixInsertTicket(buildTestTicket(open));
        const second = buildTestTicket({ ...open, ticketId: "ticket-2" });
        expect(await adapter.tixFixInsertTicket(second)).toBe("conflict");
        expect(await adapter.tixFixGetTicket("ticket-2")).toBeNull();

        await adapter.tixFixUpdateTicket("ticket-1", { openFingerprint: null });
        expect(await adapter.tixFixInsertTicket(second)).toBe("written");
        expect(
          await adapter.tixFixUpdateTicket("ticket-1", {
            openFingerprint: "same",
          }),
        ).toBe("conflict");
      });

      it("allows many tickets without a fingerprint", async () => {
        await adapter.tixFixInsertTicket(buildTestTicket());
        expect(
          await adapter.tixFixInsertTicket(
            buildTestTicket({ ticketId: "ticket-2" }),
          ),
        ).toBe("written");
      });

      it("updates only the given fields", async () => {
        const ticket = buildTestTicket({ assigneeId: "developer-1" });
        await adapter.tixFixInsertTicket(ticket);
        const changes = {
          status: "in_progress" as const,
          assigneeId: null,
          tags: ["new"],
          affectedUserIds: ["user-9"],
          updatedAt: THIRD_TIME,
        };
        expect(await adapter.tixFixUpdateTicket("ticket-1", changes)).toBe(
          "written",
        );
        expect(await adapter.tixFixGetTicket("ticket-1")).toEqual({
          ...ticket,
          ...changes,
        });
        // Repeating the same update must not be mistaken for a missing row.
        expect(await adapter.tixFixUpdateTicket("ticket-1", changes)).toBe(
          "written",
        );
        expect(await adapter.tixFixUpdateTicket("missing", changes)).toBe(
          "missing",
        );
      });

      it("counts concurrent occurrences without losing any", async () => {
        await adapter.tixFixInsertTicket(
          buildTestTicket({ fingerprint: "same", openFingerprint: "same" }),
        );
        const affectedUserIds = ["user-2", "user-3", "user-2", null];
        await Promise.all(
          affectedUserIds.map((affectedUserId) =>
            adapter.tixFixRecordTicketOccurrence({
              openFingerprint: "same",
              affectedUserId,
              occurredAt: THIRD_TIME,
            }),
          ),
        );
        const ticket = await adapter.tixFixGetTicket("ticket-1");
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
        await adapter.tixFixInsertTicket(
          buildTestTicket({ fingerprint: "same", openFingerprint: "same" }),
        );
        const occurrence = { affectedUserId: "user-2", occurredAt: THIRD_TIME };
        const updated = await adapter.tixFixRecordTicketOccurrence({
          ...occurrence,
          openFingerprint: "same",
        });
        expect(updated).toMatchObject({
          ticketId: "ticket-1",
          occurrenceCount: 2,
          affectedUserIds: ["user-2"],
        });
        expect(
          await adapter.tixFixRecordTicketOccurrence({
            ...occurrence,
            openFingerprint: "unknown",
          }),
        ).toBeNull();
      });

      it("filters and pages newest first, including equal timestamps", async () => {
        await adapter.tixFixInsertTicket(
          buildTestTicket({ ticketId: "a", tags: ["billing"] }),
        );
        await adapter.tixFixInsertTicket(
          buildTestTicket({
            ticketId: "b",
            status: "closed",
            assigneeId: "developer-1",
          }),
        );
        await adapter.tixFixInsertTicket(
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
          query: Partial<Parameters<typeof adapter.tixFixListTickets>[0]>,
        ) => {
          const tickets = await adapter.tixFixListTickets({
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
      const historyEntry = {
        historyId: "history-1",
        ticketId: "ticket-1",
        actorId: "developer-1",
        actorRole: "developer" as const,
        field: "tags",
        previousValue: null,
        nextValue: ["billing"],
        createdAt: FIRST_TIME,
      };

      beforeEach(async () => {
        await adapter.tixFixInsertTicket(buildTestTicket());
      });

      it("stores each record type oldest first", async () => {
        const later = comment("comment-2", THIRD_TIME);
        const earlier = comment("comment-1", FIRST_TIME);
        await adapter.tixFixInsertTicketComment(later);
        await adapter.tixFixInsertTicketComment(earlier);
        await adapter.tixFixInsertTicketAttachment(attachment);
        await adapter.tixFixInsertTicketHistoryEntries([historyEntry]);
        await adapter.tixFixInsertTicketHistoryEntries([]);

        expect(await adapter.tixFixListTicketComments("ticket-1")).toEqual([
          earlier,
          later,
        ]);
        expect(await adapter.tixFixListTicketAttachments("ticket-1")).toEqual([
          attachment,
        ]);
        expect(
          await adapter.tixFixListTicketHistoryEntries("ticket-1"),
        ).toEqual([historyEntry]);
        expect(await adapter.tixFixListTicketComments("missing")).toEqual([]);
      });

      it("keeps the trail after the log is purged", async () => {
        const events = [
          buildTestLogEvent({ eventId: "late", occurredAt: SECOND_TIME }),
          buildTestLogEvent({ eventId: "early" }),
        ];
        await adapter.tixFixInsertLogEvents(events);
        await adapter.tixFixInsertTicketTrailEvents("ticket-1", events);
        await adapter.tixFixInsertTicketTrailEvents("ticket-1", []);
        await adapter.tixFixDeleteLogEventsBefore(THIRD_TIME);
        expect(await adapter.tixFixListTicketTrailEvents("ticket-1")).toEqual([
          events[1],
          events[0],
        ]);
      });

      it("allows one event on several tickets", async () => {
        const event = buildTestLogEvent();
        await adapter.tixFixInsertTicket(
          buildTestTicket({ ticketId: "ticket-2" }),
        );
        await adapter.tixFixInsertTicketTrailEvents("ticket-1", [event]);
        await adapter.tixFixInsertTicketTrailEvents("ticket-2", [event]);
        expect(await adapter.tixFixListTicketTrailEvents("ticket-2")).toEqual([
          event,
        ]);
      });

      it("deletes a ticket with everything attached to it", async () => {
        await adapter.tixFixInsertTicketComment(
          comment("comment-1", FIRST_TIME),
        );
        await adapter.tixFixInsertTicketAttachment(attachment);
        await adapter.tixFixInsertTicketHistoryEntries([historyEntry]);
        await adapter.tixFixInsertTicketTrailEvents("ticket-1", [
          buildTestLogEvent(),
        ]);
        await adapter.tixFixDeleteTicket("ticket-1");
        await adapter.tixFixDeleteTicket("missing");

        const remaining = await Promise.all([
          adapter.tixFixListTicketComments("ticket-1"),
          adapter.tixFixListTicketAttachments("ticket-1"),
          adapter.tixFixListTicketHistoryEntries("ticket-1"),
          adapter.tixFixListTicketTrailEvents("ticket-1"),
        ]);
        expect(await adapter.tixFixGetTicket("ticket-1")).toBeNull();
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
        expect(await adapter.tixFixInsertIdentityLink(link)).toEqual(link);
        expect(
          await adapter.tixFixInsertIdentityLink({ ...link, userId: "user-2" }),
        ).toEqual(link);
        expect(await adapter.tixFixListLinkedAnonymousIds("user-1")).toEqual([
          "anonymous-1",
        ]);
        expect(await adapter.tixFixListLinkedAnonymousIds("user-2")).toEqual(
          [],
        );
        await adapter.tixFixDeleteIdentityLinksForUser("user-1");
        expect(await adapter.tixFixListLinkedAnonymousIds("user-1")).toEqual(
          [],
        );
      });
    });
  });
}
