import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createQuickTixPostgresAdapter } from "../../src/adapters/postgres";
import { createQuickTixSupabaseAdapter } from "../../src/adapters/supabase";
import {
  buildTestLogEvent,
  buildTestTicket,
} from "./quickTixAdapterConformance";

const FIRST_TIME = "2026-01-01T10:00:00.000Z";

function createStubbedAdapter(...responses: Response[]) {
  const fetchStub = vi.fn<typeof fetch>();
  for (const response of responses) fetchStub.mockResolvedValueOnce(response);
  const client = createClient("https://project.supabase.co", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchStub },
  });
  const readRequest = (index: number) => {
    const [input, init] = fetchStub.mock.calls[index] ?? [];
    const url = new URL(input instanceof Request ? input.url : String(input));
    return {
      url,
      method: init?.method,
      headers: new Headers(init?.headers),
      body:
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as unknown)
          : null,
    };
  };
  return { adapter: createQuickTixSupabaseAdapter({ client }), readRequest };
}

const withCount = (count: number) =>
  new Response(null, {
    status: 204,
    headers: { "content-range": `*/${count}` },
  });

describe("supabase adapter requests", () => {
  it("quotes identifiers so they cannot extend the filter", async () => {
    const { adapter, readRequest } = createStubbedAdapter(Response.json([]));
    await adapter.quickTixListLogEvents({
      scope: { userId: 'a",user_id.neq."', anonymousIds: ["x),y", "z\\"] },
      occurredSince: FIRST_TIME,
      limit: 10,
    });
    const { url } = readRequest(0);
    expect(url.pathname).toBe("/rest/v1/quicktix_log_events");
    expect(url.searchParams.get("or")).toBe(
      String.raw`(user_id.eq."a\",user_id.neq.\"",and(user_id.is.null,anonymous_id.in.("x),y","z\\")))`,
    );
    expect(url.searchParams.get("occurred_at")).toBe(`gte.${FIRST_TIME}`);
    expect(url.searchParams.get("order")).toBe(
      "occurred_at.desc,event_id.desc",
    );
    expect(url.searchParams.get("limit")).toBe("10");
  });

  it("keeps reading when the project caps the page size", async () => {
    const toRow = (eventId: string) => ({
      event_id: eventId,
      user_id: "user-1",
      anonymous_id: null,
      session_id: "session-1",
      kind: "custom",
      name: "checkout_started",
      data: buildTestLogEvent().data,
      occurred_at: "2026-01-01T10:00:00+00:00",
    });
    const { adapter, readRequest } = createStubbedAdapter(
      Response.json([toRow("c"), toRow("b")]),
      Response.json([toRow("a")]),
      Response.json([]),
    );
    const events = await adapter.quickTixListLogEvents({
      scope: { userId: "user-1", anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    expect(events).toEqual(
      ["c", "b", "a"].map((eventId) => buildTestLogEvent({ eventId })),
    );
    expect(readRequest(1).url.searchParams.get("offset")).toBe("2");
  });

  it("skips repeated events and reports deletions", async () => {
    const { adapter, readRequest } = createStubbedAdapter(
      new Response(null, { status: 201 }),
      withCount(3),
    );
    await adapter.quickTixInsertLogEvents([buildTestLogEvent()]);
    const insert = readRequest(0);
    expect(insert.url.searchParams.get("on_conflict")).toBe("event_id");
    expect(insert.headers.get("prefer")).toContain(
      "resolution=ignore-duplicates",
    );
    expect(insert.body).toMatchObject([
      { event_id: "event-1", occurred_at: FIRST_TIME },
    ]);
    expect(await adapter.quickTixDeleteLogEventsBefore(FIRST_TIME)).toBe(3);
  });

  it("maps update results, conflicts and other failures", async () => {
    const { adapter } = createStubbedAdapter(
      withCount(1),
      withCount(0),
      Response.json({ code: "23505", message: "duplicate" }, { status: 409 }),
      Response.json({ code: "42501", message: "denied" }, { status: 403 }),
    );
    const update = () =>
      adapter.quickTixUpdateTicket("ticket-1", { status: "closed" });
    expect(await update()).toBe("written");
    expect(await update()).toBe("missing");
    expect(await update()).toBe("conflict");
    await expect(update()).rejects.toMatchObject({ code: "storage_failure" });
  });

  it("combines ticket filters", async () => {
    const { adapter, readRequest } = createStubbedAdapter(Response.json([]));
    await adapter.quickTixListTickets({
      reporterScope: { userId: "user-1", anonymousIds: [] },
      statuses: ["open", "reopened"],
      tag: "billing",
      after: { createdAt: FIRST_TIME, ticketId: "t" },
      limit: 5,
    });
    const { searchParams } = readRequest(0).url;
    expect(searchParams.getAll("or")).toEqual([
      '(reporter_user_id.eq."user-1",and(reporter_user_id.is.null,reporter_anonymous_id.in.()))',
      `(created_at.lt."${FIRST_TIME}",and(created_at.eq."${FIRST_TIME}",ticket_id.lt."t"))`,
    ]);
    expect(searchParams.get("status")).toBe("in.(open,reopened)");
    expect(searchParams.get("tags")).toBe('cs.["billing"]');
  });
});

describe("supabase schema", () => {
  const database = new PGlite();
  const readSchema = (fileName: string) =>
    readFile(new URL(`../../schema/${fileName}`, import.meta.url), "utf8");
  afterAll(() => database.close());

  it("locks browsers out and counts occurrences for the server", async () => {
    await database.exec(
      "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;",
    );
    await database.exec(await readSchema("postgres.sql"));
    const supabaseSchema = await readSchema("supabase.sql");
    await database.exec(supabaseSchema);
    await database.exec(supabaseSchema);
    await createQuickTixPostgresAdapter({
      pool: database,
    }).quickTixInsertTicket(
      buildTestTicket({ fingerprint: "same", openFingerprint: "same" }),
    );
    const callFunction = (userId: string | null) =>
      database.query(
        "SELECT * FROM public.quicktix_record_ticket_occurrence($1, $2, $3)",
        ["same", userId, FIRST_TIME],
      );

    for (const role of ["anon", "authenticated"]) {
      await database.exec(`SET ROLE ${role}`);
      await expect(callFunction("user-2")).rejects.toThrow("permission denied");
      await expect(
        database.query("SELECT * FROM quicktix_tickets"),
      ).rejects.toThrow("permission denied");
      await database.exec("RESET ROLE");
    }

    await database.exec("SET ROLE service_role");
    await callFunction("user-2");
    await callFunction("user-2");
    const { rows } = await callFunction(null);
    await database.exec("RESET ROLE");
    expect(rows).toMatchObject([
      { occurrence_count: 4, affected_user_ids: ["user-2"] },
    ]);
  });
});
