import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createQuickTixMemoryAdapter } from "../../src/adapters/memory";
import {
  createQuickTixNodeHttpHandler,
  type QuickTixServer,
  type QuickTixServerConfig,
} from "../../src/server";
import {
  QUICKTIX_ANONYMOUS_ID_HEADER,
  QUICKTIX_MAX_REQUEST_BODY_BYTES,
} from "../../src/shared/quickTixConstants";
import {
  buildEventInput,
  createTestServer,
  TEST_NOW,
} from "./quickTixServerTestKit";

const BASE_URL = "https://app.example.com/api/quicktix";
const TICKET_INPUT = {
  title: "Cannot pay",
  description: "Button does nothing",
};

/** Reads the role and user from a test header, as a host app would from a session. */
const resolveCaller: QuickTixServerConfig["resolveCaller"] = (request) => {
  const [role, userId] = (request.headers.get("x-test-user") ?? "").split(":");
  if (!userId) return null;
  return { userId, role: role === "support" ? "support" : "user" };
};

function buildRequest(
  method: string,
  path: string,
  {
    user,
    body,
    headers,
  }: {
    user?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  return new Request(BASE_URL + path, {
    method,
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(user && { "x-test-user": user }),
      ...headers,
    },
    ...(body !== undefined && {
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  });
}

async function send(server: QuickTixServer, request: Request) {
  const response = await server.quickTixHandleRequest(request);
  const payload = (await response.json()) as Record<string, unknown>;
  return { status: response.status, payload };
}

describe("quickTixHandleRequest", () => {
  it("serves the full ticket flow", async () => {
    const { server } = createTestServer({ resolveCaller });
    const created = await send(
      server,
      buildRequest("POST", "/tickets", {
        user: "user:alice",
        body: TICKET_INPUT,
      }),
    );
    expect(created.status).toBe(201);
    expect(created.payload).not.toHaveProperty("affectedUserIds");
    const ticketPath = `/tickets/${String(created.payload["ticketId"])}`;

    const updated = await send(
      server,
      buildRequest("PATCH", ticketPath, {
        user: "support:sam",
        body: { status: "in_progress", tags: ["billing"] },
      }),
    );
    expect(updated.payload).toMatchObject({ status: "in_progress" });
    const commented = await send(
      server,
      buildRequest("POST", `${ticketPath}/comments`, {
        user: "support:sam",
        body: { body: "On it" },
      }),
    );
    expect(commented.status).toBe(201);
    const attached = await send(
      server,
      buildRequest("POST", `${ticketPath}/attachments`, {
        user: "user:alice",
        body: {
          fileName: "a.png",
          contentType: "image/png",
          sizeBytes: 10,
          url: "https://files.example.com/a.png",
        },
      }),
    );
    expect(attached.status).toBe(201);

    const details = await send(
      server,
      buildRequest("GET", ticketPath, { user: "user:alice" }),
    );
    expect(details.payload["comments"]).toHaveLength(1);
    expect(details.payload["attachments"]).toHaveLength(1);
    const listed = await send(
      server,
      buildRequest(
        "GET",
        "/tickets?status=in_progress&tag=billing&pageSize=5",
        {
          user: "support:sam",
        },
      ),
    );
    expect(listed.payload["tickets"]).toHaveLength(1);
  });

  it("corrects events from a device with a wrong clock", async () => {
    const { server, storage } = createTestServer({ resolveCaller });
    const { status, payload } = await send(
      server,
      buildRequest("POST", "/log-events", {
        body: {
          anonymousId: "anonymous-1",
          sentAt: "2020-01-01T00:01:00.000Z",
          events: [buildEventInput({ occurredAt: "2020-01-01T00:00:00.000Z" })],
        },
      }),
    );
    expect([status, payload]).toEqual([202, { accepted: 1 }]);
    const [event] = await storage.quickTixListLogEvents({
      scope: { userId: null, anonymousIds: ["anonymous-1"] },
      occurredSince: null,
      limit: null,
    });
    const oneMinute = 60_000;
    expect(event?.occurredAt).toBe(
      new Date(new Date(TEST_NOW).getTime() - oneMinute).toISOString(),
    );
  });

  it("takes identity only from resolveCaller", async () => {
    const { server } = createTestServer({ resolveCaller });
    const linkAs = (user: string | undefined, userId: string) =>
      send(
        server,
        buildRequest("POST", "/identity", {
          ...(user && { user }),
          body: { userId },
          headers: { [QUICKTIX_ANONYMOUS_ID_HEADER]: "anonymous-1" },
        }),
      );
    expect((await linkAs(undefined, "alice")).status).toBe(403);
    expect((await linkAs("user:bob", "alice")).status).toBe(403);
    expect((await linkAs("user:alice", "alice")).status).toBe(200);
  });

  it("refuses activity that belongs to another user", async () => {
    const { server, storage } = createTestServer({ resolveCaller });
    const sendAs = (path: string, content: object, user?: string) =>
      send(
        server,
        buildRequest("POST", path, {
          ...(user && { user }),
          headers: { [QUICKTIX_ANONYMOUS_ID_HEADER]: "browser-1" },
          body: { ...content, expectedUserId: "alice" },
        }),
      );
    const buildEvents = () => ({ events: [buildEventInput()] });
    const report = { error: { name: "Error", message: "boom", stack: null } };
    for (const [path, content] of [
      ["/log-events", buildEvents()],
      ["/error-reports", report],
      ["/tickets", TICKET_INPUT],
    ] as const) {
      const { status, payload } = await sendAs(path, content, "user:bob");
      expect(status).toBe(409);
      expect(payload).toMatchObject({ error: { code: "conflict" } });
    }
    expect(await storage.quickTixListTickets({ limit: 1 })).toEqual([]);

    // Naming a user never logs anyone in.
    expect((await sendAs("/log-events", buildEvents())).status).toBe(202);
    expect(
      (await sendAs("/log-events", buildEvents(), "user:alice")).status,
    ).toBe(202);
    const listFor = (userId: string) =>
      storage.quickTixListLogEvents({
        scope: { userId, anonymousIds: [] },
        occurredSince: null,
        limit: null,
      });
    expect(await listFor("alice")).toHaveLength(1);
    expect(await listFor("bob")).toEqual([]);
  });

  it("groups client errors and honours the trigger", async () => {
    const report = {
      body: { error: { name: "TypeError", message: "x is undefined" } },
    };
    const { server } = createTestServer({ resolveCaller });
    const first = await send(
      server,
      buildRequest("POST", "/error-reports", report),
    );
    const second = await send(
      server,
      buildRequest("POST", "/error-reports", report),
    );
    expect(first.payload["grouped"]).toBe(false);
    expect(second.payload).toEqual({
      ticketId: first.payload["ticketId"],
      grouped: true,
    });
    const switchedOff = createTestServer({ triggers: { clientError: false } });
    const ignored = await send(
      switchedOff.server,
      buildRequest("POST", "/error-reports", report),
    );
    expect(ignored.payload["ticketId"]).toBeNull();
  });

  it.each([
    ["unknown route", buildRequest("GET", "/nope"), 404],
    [
      "path outside the base path",
      new Request("https://app.example.com/api/quicktixed/tickets"),
      404,
    ],
    ["wrong method", buildRequest("DELETE", "/tickets", { body: {} }), 405],
    ["malformed JSON", buildRequest("POST", "/tickets", { body: "{" }), 400],
    [
      "JSON that is not an object",
      buildRequest("POST", "/tickets", { body: [] }),
      400,
    ],
    ["invalid status filter", buildRequest("GET", "/tickets?status=lost"), 400],
    ["invalid page size", buildRequest("GET", "/tickets?pageSize=ten"), 400],
    [
      "events without identity",
      buildRequest("POST", "/log-events", { body: { events: [] } }),
      400,
    ],
    [
      "form content type",
      buildRequest("POST", "/tickets", {
        body: "title=x",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
      415,
    ],
    [
      "oversized body",
      buildRequest("POST", "/tickets", {
        body: { title: "x".repeat(QUICKTIX_MAX_REQUEST_BODY_BYTES) },
      }),
      413,
    ],
  ])("answers %s with the right status", async (_name, request, status) => {
    const { server, onInternalError } = createTestServer({ resolveCaller });
    const result = await send(server, request);
    expect(result.status).toBe(status);
    expect(result.payload).toHaveProperty("error.code");
    expect(onInternalError).not.toHaveBeenCalled();
  });

  it("redacts secrets in raw error reports before storing them", async () => {
    const { server, storage } = createTestServer({ resolveCaller });
    const reports = [
      { name: "token=s3cr3t", message: "synthetic", stack: null },
      { name: "token", message: "s3cr3t", stack: null },
      {
        name: "Error",
        message: "password: s3cr3t",
        stack: "at pay (?secret=s3cr3t)",
      },
    ];
    for (const error of reports) {
      const { status } = await send(
        server,
        buildRequest("POST", "/error-reports", { body: { error } }),
      );
      expect(status).toBe(202);
    }
    const stored = await storage.quickTixListTickets({ limit: 10 });
    expect(stored).toHaveLength(reports.length);
    expect(JSON.stringify(stored)).not.toContain("s3cr3t");
  });

  it("refuses a ticket without any identity", async () => {
    const { server } = createTestServer({ resolveCaller });
    const { status, payload } = await send(
      server,
      buildRequest("POST", "/tickets", { body: TICKET_INPUT }),
    );
    expect([status, payload]).toMatchObject([
      400,
      { error: { code: "invalid_input" } },
    ]);
  });

  it("asks the host before it reads a body or identifies the caller", async () => {
    const identify = vi.fn(resolveCaller);
    const admitRequest = vi.fn<(request: Request) => boolean>(
      (request) => request.headers.get("x-test-user") !== "user:mallory",
    );
    const { server, storage } = createTestServer({
      resolveCaller: identify,
      admitRequest,
    });
    const submitAs = (user: string) => {
      const request = buildRequest("POST", "/tickets", {
        user,
        body: TICKET_INPUT,
      });
      return send(server, request).then((result) => ({ ...result, request }));
    };
    const refused = await submitAs("user:mallory");
    expect(refused).toMatchObject({
      status: 429,
      payload: { error: { code: "rate_limited" } },
    });
    expect(refused.request.bodyUsed).toBe(false);
    expect(identify).not.toHaveBeenCalled();
    expect(await storage.quickTixListTickets({ limit: 1 })).toEqual([]);
    expect((await submitAs("user:alice")).status).toBe(201);
  });

  it("hides internal failures from the caller but reports them", async () => {
    const storage = createQuickTixMemoryAdapter();
    storage.quickTixListTickets = () =>
      Promise.reject(new Error("password=hunter2 rejected"));
    const { server, onInternalError } = createTestServer({ storage });
    const { status, payload } = await send(
      server,
      buildRequest("GET", "/tickets"),
    );
    expect(status).toBe(500);
    expect(JSON.stringify(payload)).not.toContain("hunter2");
    expect(onInternalError).toHaveBeenCalledOnce();
  });
});

describe("createQuickTixNodeHttpHandler", () => {
  const closers: (() => void)[] = [];
  afterEach(() => {
    for (const close of closers.splice(0)) close();
  });

  async function listen(listener: RequestListener): Promise<string> {
    const httpServer = createServer(listener);
    closers.push(() => httpServer.close());
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const { port } = httpServer.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  const postTicket = (origin: string, body = JSON.stringify(TICKET_INPUT)) =>
    fetch(`${origin}/api/quicktix/tickets`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user:alice",
      },
      body,
    });

  it("bridges plain Node requests, including unicode bodies", async () => {
    const { server } = createTestServer({ resolveCaller });
    const handle = createQuickTixNodeHttpHandler(server);
    const origin = await listen((request, response) => {
      void handle(request, response);
    });
    const response = await postTicket(
      origin,
      JSON.stringify({ ...TICKET_INPUT, title: "Zahlung schlägt fehl 💳" }),
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      title: "Zahlung schlägt fehl 💳",
    });
  });

  it("supports Express-style mounting and parsed bodies", async () => {
    const { server } = createTestServer({ resolveCaller });
    const handle = createQuickTixNodeHttpHandler(server);
    const origin = await listen((request, response) => {
      request.resume();
      Object.assign(request, {
        originalUrl: request.url,
        url: "/tickets",
        body: TICKET_INPUT,
      });
      void handle(request, response);
    });
    expect((await postTicket(origin)).status).toBe(201);
  });

  it("rejects oversized bodies", async () => {
    const { server } = createTestServer({ resolveCaller });
    const handle = createQuickTixNodeHttpHandler(server);
    const origin = await listen((request, response) => {
      void handle(request, response);
    });
    const oversized = "x".repeat(QUICKTIX_MAX_REQUEST_BODY_BYTES + 1);
    const status = await postTicket(origin, oversized).then(
      (response) => response.status,
      // The server may close the socket before the upload finishes.
      () => 413,
    );
    expect(status).toBe(413);
  });
});
