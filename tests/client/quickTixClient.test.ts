// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createQuickTixClient,
  type QuickTixClient,
  type QuickTixClientConfig,
  type QuickTixTransportRequest,
  type QuickTixTransportResponse,
} from "../../src/client";
import {
  QUICKTIX_ANONYMOUS_ID_HEADER,
  QUICKTIX_ANONYMOUS_ID_STORAGE_KEY,
  QUICKTIX_MAX_REQUEST_BODY_BYTES,
  QUICKTIX_REDACTED_VALUE,
} from "../../src/shared/quickTixConstants";
import type { QuickTixLogEventInput } from "../../src/shared/quickTixTypes";

const SILENT_CAPTURE = {
  errors: false,
  network: false,
  navigation: false,
  interactions: false,
  console: false,
  environment: false,
};

const clients: QuickTixClient[] = [];

function startClient(config: QuickTixClientConfig = {}) {
  const requests: QuickTixTransportRequest[] = [];
  const respond = vi.fn<
    (request: QuickTixTransportRequest) => QuickTixTransportResponse
  >(() => ({ status: 200, body: {} }));
  const onInternalError = vi.fn<(error: unknown) => void>();
  const client = createQuickTixClient({
    capture: SILENT_CAPTURE,
    onInternalError,
    transport: (request) => {
      requests.push(request);
      return new Promise((resolve) => {
        resolve(respond(request));
      });
    },
    ...config,
  });
  clients.push(client);
  const sentEvents = () =>
    requests
      .filter((request) => request.path === "/log-events")
      .flatMap(
        (request) =>
          request.body?.["events"] as unknown as QuickTixLogEventInput[],
      );
  const paths = () => requests.map((request) => request.path);
  return { client, requests, respond, onInternalError, sentEvents, paths };
}

const only = (source: keyof typeof SILENT_CAPTURE) => ({
  capture: { ...SILENT_CAPTURE, [source]: true },
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

afterEach(async () => {
  await Promise.all(
    clients.splice(0).map((client) => client.quickTixShutdown()),
  );
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("logging and delivery", () => {
  it("batches events after the flush interval", async () => {
    vi.useFakeTimers();
    const { client, requests, sentEvents } = startClient();
    client.quickTixLogEvent("first", { cartSize: 3, password: "hunter2" });
    client.quickTixLogEvent("second");
    expect(requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(requests).toHaveLength(1);
    expect(sentEvents()).toMatchObject([
      {
        kind: "custom",
        name: "first",
        data: { cartSize: 3, password: QUICKTIX_REDACTED_VALUE },
      },
      { name: "second" },
    ]);
  });

  it("keeps events through an outage, retrying with a growing delay", async () => {
    vi.useFakeTimers();
    const { client, requests, respond, sentEvents } = startClient();
    respond.mockImplementation(() => {
      throw new TypeError("offline");
    });
    client.quickTixLogEvent("kept");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(requests).toHaveLength(1);
    respond.mockImplementation(() => ({ status: 202, body: {} }));
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(2);
    const [failed, retried] = sentEvents();
    expect(retried?.eventId).toBe(failed?.eventId);
  });

  it("drops a batch the server refuses instead of retrying forever", async () => {
    const { client, requests, respond, onInternalError } = startClient();
    respond.mockReturnValue({
      status: 400,
      body: { error: { code: "invalid_input", message: "bad" } },
    });
    client.quickTixLogEvent("refused");
    await client.quickTixFlush();
    await client.quickTixFlush();
    expect(requests).toHaveLength(1);
    expect(onInternalError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });

  it("keeps only the newest events when the buffer is full", async () => {
    const { client, sentEvents } = startClient({ maxBufferedEvents: 2 });
    for (const name of ["a", "b", "c"]) client.quickTixLogEvent(name);
    await client.quickTixFlush();
    expect(sentEvents().map((event) => event.name)).toEqual(["b", "c"]);
  });

  it("reports a full buffer once until sending works again", async () => {
    const { client, onInternalError } = startClient({ maxBufferedEvents: 1 });
    for (const name of ["a", "b", "c"]) client.quickTixLogEvent(name);
    expect(onInternalError).toHaveBeenCalledOnce();
    await client.quickTixFlush();
    for (const name of ["d", "e"]) client.quickTixLogEvent(name);
    expect(onInternalError).toHaveBeenCalledTimes(2);
  });

  it("applies the host's scrubber and survives one that throws", async () => {
    const { client, sentEvents, onInternalError } = startClient({
      redact: (event) => {
        if (event.name === "broken") throw new Error("scrubber");
        return event.name === "dropped" ? null : event;
      },
    });
    for (const name of ["dropped", "broken", "kept", ""]) {
      client.quickTixLogEvent(name);
    }
    await client.quickTixFlush();
    expect(sentEvents().map((event) => event.name)).toEqual(["kept"]);
    expect(onInternalError).toHaveBeenCalledTimes(2);
  });

  it("hands events over when the page is hidden", () => {
    const { client, requests } = startClient();
    client.quickTixLogEvent("last words");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(requests).toMatchObject([
      {
        isPageClosing: true,
        body: {
          anonymousId: localStorage.getItem(QUICKTIX_ANONYMOUS_ID_STORAGE_KEY),
        },
      },
    ]);
  });

  it("works when the browser blocks storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const { client, requests } = startClient();
    client.quickTixLogEvent("private mode");
    await client.quickTixFlush();
    expect(requests[0]?.headers[QUICKTIX_ANONYMOUS_ID_HEADER]).toBeTruthy();
  });
});

describe("request sizes", () => {
  const measureBody = ({ body }: QuickTixTransportRequest) =>
    new TextEncoder().encode(JSON.stringify(body)).byteLength;
  const hidePage = () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const listNames = (count: number) =>
    Array.from({ length: count }, (_, index) => `event ${index}`);
  const logAll = (client: QuickTixClient, names: string[], text: string) => {
    for (const name of names) {
      client.quickTixLogEvent(name, { a: text, b: text, c: text });
    }
  };

  it.each([
    ["plain", "x"],
    ["multibyte", "漢"],
    ["escaped", "\n"],
  ])("keeps every batch of %s text acceptable", async (_, character) => {
    const { client, requests, sentEvents, onInternalError } = startClient();
    const names = listNames(50);
    logAll(client, names, character.repeat(8_000));
    await client.quickTixFlush();
    for (const request of requests) {
      expect(measureBody(request)).toBeLessThan(
        QUICKTIX_MAX_REQUEST_BODY_BYTES,
      );
    }
    expect(sentEvents().map((event) => event.name)).toEqual(names);
    expect(onInternalError).not.toHaveBeenCalled();
  });

  it("adapts to a proxy that allows less than the server", async () => {
    const { client, requests, respond, sentEvents, onInternalError } =
      startClient();
    const limit = 100_000;
    respond.mockImplementation((request) => ({
      status: measureBody(request) > limit ? 413 : 202,
      body: null,
    }));
    const names = listNames(20);
    logAll(client, names, "x".repeat(8_000));
    await client.quickTixFlush();
    const accepted = requests.filter(
      (request) => measureBody(request) <= limit,
    );
    const acceptedNames = accepted.flatMap((request) =>
      (request.body?.["events"] as unknown as QuickTixLogEventInput[]).map(
        (event) => event.name,
      ),
    );
    expect(acceptedNames).toEqual(names);
    expect(sentEvents().length).toBeGreaterThan(names.length);
    expect(onInternalError).not.toHaveBeenCalled();
  });

  it("drops only the single event that is refused", async () => {
    const { client, respond, sentEvents, onInternalError } = startClient();
    respond.mockImplementation((request) => ({
      status: JSON.stringify(request.body).includes("huge") ? 413 : 202,
      body: null,
    }));
    for (const name of ["before", "huge", "after"])
      client.quickTixLogEvent(name);
    await client.quickTixFlush();
    expect(sentEvents().at(-1)?.name).toBe("after");
    expect(onInternalError).toHaveBeenCalledOnce();
    expect(onInternalError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "payload_too_large" }),
    );
  });

  it("drops an event that no request could hold", async () => {
    const { client, requests, onInternalError } = startClient();
    const texts = Array.from({ length: 100 }, () => "漢".repeat(8_000));
    client.quickTixLogEvent("impossible", { texts });
    await client.quickTixFlush();
    expect(requests).toEqual([]);
    expect(onInternalError).toHaveBeenCalledOnce();
  });

  it("stays within the browser's limit when the page closes", async () => {
    vi.useFakeTimers();
    const { client, requests, sentEvents } = startClient();
    const names = listNames(10);
    logAll(client, names, "x".repeat(8_000));
    hidePage();
    const closing = [...requests];
    const total = closing.reduce((sum, item) => sum + measureBody(item), 0);
    expect(closing.length).toBeGreaterThan(0);
    expect(total).toBeLessThan(64 * 1_024);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sentEvents().map((event) => event.name)).toEqual(names);
  });

  it("keeps events that a closing page could not hand over", async () => {
    vi.useFakeTimers();
    const { client, respond, sentEvents } = startClient();
    respond.mockImplementationOnce(() => {
      throw new TypeError("keepalive quota");
    });
    client.quickTixLogEvent("kept");
    hidePage();
    await vi.advanceTimersByTimeAsync(5_000);
    const [failed, retried] = sentEvents();
    expect(retried?.eventId).toBe(failed?.eventId);
  });
});

describe("switching users", () => {
  const readUsers = (requests: QuickTixTransportRequest[]) =>
    requests
      .filter((request) => request.path === "/log-events")
      .map((request) => request.body?.["expectedUserId"] ?? null);

  it("never sends one user's events after another logs in", async () => {
    const { client, respond, sentEvents } = startClient();
    await client.quickTixIdentifyUser("alice");
    client.quickTixLogEvent("alice_private_event");
    respond.mockImplementationOnce(() => {
      throw new TypeError("offline");
    });
    await client.quickTixFlush();
    expect(sentEvents()).toHaveLength(1);

    await client.quickTixIdentifyUser("bob");
    client.quickTixLogEvent("bob_event");
    await client.quickTixFlush();
    expect(sentEvents().map((event) => event.name)).toEqual([
      "alice_private_event",
      "bob_event",
    ]);
  });

  it("does not retry a batch that was in flight during the switch", async () => {
    const failures: ((error: Error) => void)[] = [];
    const requests: QuickTixTransportRequest[] = [];
    const { client } = startClient({
      transport: (request) => {
        requests.push(request);
        if (request.path === "/identity") {
          return Promise.resolve({ status: 200, body: {} });
        }
        return new Promise((_, reject) => {
          failures.push(reject);
        });
      },
    });
    await client.quickTixIdentifyUser("alice");
    client.quickTixLogEvent("alice_private_event");
    const flushed = client.quickTixFlush();
    await client.quickTixIdentifyUser("bob");
    failures[0]?.(new TypeError("offline"));
    await flushed;
    await client.quickTixFlush();
    expect(readUsers(requests)).toEqual(["alice"]);
  });

  it("names the user the events belong to, also for earlier ones", async () => {
    const { client, requests } = startClient();
    client.quickTixLogEvent("before login");
    await client.quickTixFlush();
    client.quickTixLogEvent("still before login");
    await client.quickTixIdentifyUser("alice");
    await client.quickTixFlush();
    expect(readUsers(requests)).toEqual([null, "alice"]);
    const ids = requests.map(
      (request) => request.headers[QUICKTIX_ANONYMOUS_ID_HEADER],
    );
    expect(new Set(ids).size).toBe(1);
  });

  it("does not report an error or ticket as the next user's", async () => {
    const { client, paths } = startClient();
    await client.quickTixIdentifyUser("alice");
    const ticket = client.quickTixSubmitTicket({
      title: "Help",
      description: "Please",
    });
    const report = client.quickTixReportError(new Error("boom"));
    const switched = client.quickTixIdentifyUser("bob");
    await expect(ticket).rejects.toMatchObject({ code: "conflict" });
    expect(await report).toEqual({ ticketId: null, grouped: false });
    expect(await switched).toBe(true);
    expect(paths()).not.toContain("/tickets");
    expect(paths()).not.toContain("/error-reports");
  });

  it("keeps a login that happens while a reset is still sending", async () => {
    const { client, requests } = startClient();
    await client.quickTixIdentifyUser("alice");
    client.quickTixLogEvent("last");
    const reset = client.quickTixResetIdentity();
    await Promise.all([reset, client.quickTixIdentifyUser("bob")]);
    client.quickTixLogEvent("bob_event");
    await client.quickTixFlush();
    const linked = requests.filter((request) => request.path === "/identity");
    const [, bobLink] = linked;
    expect(requests.at(-1)?.body).toMatchObject({ expectedUserId: "bob" });
    expect(requests.at(-1)?.headers).toEqual(bobLink?.headers);
  });

  it("ignores a late conflict from a user who has left", async () => {
    const answers: ((response: QuickTixTransportResponse) => void)[] = [];
    const { client, onInternalError } = startClient({
      transport: () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    });
    const alice = client.quickTixIdentifyUser("alice");
    const bob = client.quickTixIdentifyUser("bob");
    const bobId = localStorage.getItem(QUICKTIX_ANONYMOUS_ID_STORAGE_KEY);
    answers[1]?.({ status: 200, body: {} });
    answers[0]?.({ status: 409, body: { error: { code: "conflict" } } });
    expect(await bob).toBe(true);
    expect(await alice).toBe(false);
    expect(onInternalError).toHaveBeenCalledOnce();
    expect(localStorage.getItem(QUICKTIX_ANONYMOUS_ID_STORAGE_KEY)).toBe(bobId);
  });

  it("follows a logout in another tab", async () => {
    const tabA = startClient();
    const tabB = startClient();
    await tabA.client.quickTixIdentifyUser("alice");
    await tabB.client.quickTixIdentifyUser("alice");
    tabB.client.quickTixLogEvent("alice_private_event");
    await tabA.client.quickTixResetIdentity();

    await tabB.client.quickTixFlush();
    expect(tabB.sentEvents()).toEqual([]);
    await tabB.client.quickTixListTickets();
    const newId = localStorage.getItem(QUICKTIX_ANONYMOUS_ID_STORAGE_KEY);
    expect(tabB.requests.at(-1)?.headers).toEqual({
      [QUICKTIX_ANONYMOUS_ID_HEADER]: newId,
    });
    tabB.client.quickTixLogEvent("next visitor");
    await tabB.client.quickTixFlush();
    expect(readUsers(tabB.requests)).toEqual([null]);
  });
});

describe("identity", () => {
  const readAnonymousId = () =>
    localStorage.getItem(QUICKTIX_ANONYMOUS_ID_STORAGE_KEY);

  it("links once per user and starts afresh after a reset", async () => {
    const { client, paths } = startClient();
    const before = readAnonymousId();
    expect(await client.quickTixIdentifyUser("alice")).toBe(true);
    await client.quickTixIdentifyUser("alice");
    expect(paths()).toEqual(["/identity"]);
    await client.quickTixResetIdentity();
    expect(readAnonymousId()).not.toBe(before);
    await client.quickTixIdentifyUser("alice");
    expect(paths()).toEqual(["/identity", "/identity"]);
  });

  it("uses a new anonymous ID when the old one belongs to someone else", async () => {
    const { client, respond, requests } = startClient();
    respond.mockReturnValueOnce({
      status: 409,
      body: { error: { code: "conflict", message: "taken" } },
    });
    expect(await client.quickTixIdentifyUser("bob")).toBe(true);
    const [first, second] = requests.map(
      (request) => request.headers[QUICKTIX_ANONYMOUS_ID_HEADER],
    );
    expect(second).not.toBe(first);
  });

  it("reports a failed link without rejecting", async () => {
    const { client, respond, onInternalError } = startClient();
    respond.mockReturnValue({ status: 403, body: null });
    expect(await client.quickTixIdentifyUser("alice")).toBe(false);
    expect(onInternalError).toHaveBeenCalledOnce();
  });
});

describe("tickets", () => {
  it("sends the log before the ticket and includes the environment", async () => {
    const { client, requests, paths } = startClient({
      environment: { release: "1.2.3" },
    });
    client.quickTixLogEvent("clicked pay");
    await client.quickTixSubmitTicket({ title: "Help", description: "Please" });
    expect(paths()).toEqual(["/log-events", "/tickets"]);
    expect(requests[1]?.body).toMatchObject({
      title: "Help",
      environment: { release: "1.2.3", page: "/" },
    });
  });

  it("builds list queries and ticket paths", async () => {
    const { client, paths } = startClient();
    await client.quickTixListTickets();
    await client.quickTixListTickets({
      statuses: ["open", "reopened"],
      tag: "a&b",
      pageSize: 5,
    });
    await client.quickTixGetTicket("a/b");
    await client.quickTixUpdateTicket("1", { status: "closed" });
    await client.quickTixAddComment("1", { body: "hi" });
    expect(paths()).toEqual([
      "/tickets",
      "/tickets?status=open&status=reopened&tag=a%26b&pageSize=5",
      "/tickets/a%2Fb",
      "/tickets/1",
      "/tickets/1/comments",
    ]);
  });

  it("rejects with the server's error code", async () => {
    const { client, respond } = startClient();
    respond.mockReturnValue({
      status: 404,
      body: { error: { code: "not_found", message: "Ticket not found" } },
    });
    await expect(client.quickTixGetTicket("1")).rejects.toMatchObject({
      code: "not_found",
      message: "Ticket not found",
    });
  });
});

describe("error capture", () => {
  const raise = (error: unknown, message = "") =>
    window.dispatchEvent(new ErrorEvent("error", { error, message }));

  it("reports an uncaught error once, after its log", async () => {
    const { paths, requests } = startClient(only("errors"));
    const error = new TypeError("token=abc123 is bad");
    raise(error);
    raise(error);
    await vi.waitFor(() => {
      expect(paths()).toContain("/error-reports");
    });
    expect(paths().filter((path) => path === "/error-reports")).toHaveLength(1);
    expect(paths()[0]).toBe("/log-events");
    const report = requests.find(
      (request) => request.path === "/error-reports",
    );
    expect(report?.body).toMatchObject({ error: { name: "TypeError" } });
    expect(JSON.stringify(requests)).not.toContain("abc123");
  });

  it("handles rejections, cross-origin errors and browser noise", async () => {
    const { client, sentEvents } = startClient({
      ...only("errors"),
      autoTicketOnError: false,
    });
    const rejection = new Event("unhandledrejection");
    Object.assign(rejection, { reason: "timed out" });
    window.dispatchEvent(rejection);
    raise(null, "Script error.");
    raise(null, "ResizeObserver loop limit exceeded");
    await client.quickTixFlush();
    expect(sentEvents().map((event) => event.data["message"])).toEqual([
      "timed out",
      "Script error.",
    ]);
  });

  it("logs without a ticket when automatic tickets are off", async () => {
    const { client, paths } = startClient({
      ...only("errors"),
      autoTicketOnError: false,
    });
    raise(new Error("quiet"));
    await client.quickTixFlush();
    expect(paths()).toEqual(["/log-events"]);
    await client.quickTixReportError(new Error("explicit"));
    expect(paths()).toContain("/error-reports");
  });
});

describe("other capture sources", () => {
  it("records failed requests but not successes, aborts or its own", async () => {
    const originalFetch = vi.fn<typeof fetch>((input) => {
      const url = input as string;
      if (url.includes("offline"))
        return Promise.reject(new TypeError("offline"));
      if (url.includes("abort")) {
        return Promise.reject(new DOMException("stop", "AbortError"));
      }
      return Promise.resolve(
        new Response(null, { status: url.includes("success") ? 200 : 503 }),
      );
    });
    vi.stubGlobal("fetch", originalFetch);
    const { client, sentEvents } = startClient(only("network"));
    await fetch("/success");
    expect((await fetch("/failing?token=abc", { method: "post" })).status).toBe(
      503,
    );
    await expect(fetch("https://other.example.com/offline")).rejects.toThrow(
      "offline",
    );
    await expect(fetch("/abort")).rejects.toThrow("stop");
    await fetch("/api/quicktix/log-events");
    await client.quickTixShutdown();
    expect(sentEvents().map((event) => event.name)).toEqual([
      "POST /failing",
      "GET https://other.example.com/offline",
    ]);
    expect(sentEvents()[0]?.data).toMatchObject({ status: 503 });
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it("records route changes without query strings", async () => {
    const { client, sentEvents } = startClient(only("navigation"));
    window.history.pushState(null, "", "/cart?email=a@example.com");
    window.history.replaceState(null, "", "/cart?step=2");
    window.history.pushState(null, "", "/app#/orders?id=1");
    await client.quickTixFlush();
    expect(sentEvents().map((event) => event.name)).toEqual([
      "/",
      "/cart",
      "/app#/orders",
    ]);
  });

  it("describes interactions without ever recording field values", async () => {
    document.body.innerHTML = `
      <form id="login"><input name="email" value="alice@example.com">
      <button type="button"><b>Pay   now</b></button></form>
      <div data-quicktix-ignore><button id="private">Diagnosis</button></div>
      <p>Plain text</p>`;
    const { client, sentEvents } = startClient(only("interactions"));
    const dispatch = (selector: string, eventName: string) =>
      document
        .querySelector(selector)
        ?.dispatchEvent(new Event(eventName, { bubbles: true }));
    dispatch("b", "click");
    dispatch("input", "change");
    dispatch("form", "submit");
    dispatch("#private", "click");
    dispatch("p", "click");
    await client.quickTixFlush();
    expect(sentEvents()).toMatchObject([
      { name: "click", data: { element: "button", label: "Pay now" } },
      { name: "change", data: { element: "input", name: "email" } },
      { name: "submit", data: { element: "form", id: "login" } },
    ]);
    expect(JSON.stringify(sentEvents())).not.toContain("alice@example.com");
  });

  it("records console warnings and errors and still prints them", async () => {
    const print = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const { client, sentEvents } = startClient(only("console"));
    console.error("Failed", { code: 7 }, new Error("inner"));
    await client.quickTixFlush();
    expect(print).toHaveBeenCalledOnce();
    expect(sentEvents()).toMatchObject([
      { name: "error", data: { message: 'Failed {"code":7} Error: inner' } },
    ]);
  });

  it("removes its patches, unless another library wrapped them", async () => {
    const originalPushState = window.history.pushState;
    const first = startClient(only("navigation"));
    await first.client.quickTixShutdown();
    expect(window.history.pushState).toBe(originalPushState);

    const second = startClient(only("navigation"));
    const quickTixPushState = window.history.pushState;
    const otherLibrary: History["pushState"] = function (
      this: History,
      ...args
    ) {
      quickTixPushState.apply(this, args);
    };
    window.history.pushState = otherLibrary;
    await second.client.quickTixShutdown();
    const sentBefore = second.sentEvents().length;
    window.history.pushState(null, "", "/after");
    await second.client.quickTixFlush();
    expect(window.history.pushState).toBe(otherLibrary);
    expect(second.sentEvents()).toHaveLength(sentBefore);
    window.history.pushState = originalPushState;
  });
});

describe("default transport", () => {
  it("sends JSON with the host's headers", async () => {
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ tickets: [], nextCursor: null })),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const client = createQuickTixClient({
      endpoint: "/support/",
      capture: SILENT_CAPTURE,
      getHeaders: () => ({ authorization: "Bearer test" }),
    });
    clients.push(client);
    expect(await client.quickTixListTickets()).toEqual({
      tickets: [],
      nextCursor: null,
    });
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe("/support/tickets");
    expect(init?.headers).toMatchObject({ authorization: "Bearer test" });
    expect(init).not.toHaveProperty("body");
  });

  it("uses a beacon on page close", () => {
    const sendBeacon = vi.fn(() => true);
    Object.assign(navigator, { sendBeacon });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchSpy);
    const client = createQuickTixClient({ capture: SILENT_CAPTURE });
    clients.push(client);
    client.quickTixLogEvent("bye");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sendBeacon).toHaveBeenCalledWith(
      "/api/quicktix/log-events",
      expect.any(Blob),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, "sendBeacon");
  });
});
