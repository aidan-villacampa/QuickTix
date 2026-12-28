// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createTixFixClient,
  type TixFixClient,
  type TixFixClientConfig,
  type TixFixTransportRequest,
  type TixFixTransportResponse,
} from "../../src/client";
import {
  TIXFIX_ANONYMOUS_ID_HEADER,
  TIXFIX_ANONYMOUS_ID_STORAGE_KEY,
  TIXFIX_REDACTED_VALUE,
} from "../../src/shared/tixFixConstants";
import type { TixFixLogEventInput } from "../../src/shared/tixFixTypes";

const SILENT_CAPTURE = {
  errors: false,
  network: false,
  navigation: false,
  interactions: false,
  console: false,
  environment: false,
};

const clients: TixFixClient[] = [];

function startClient(config: TixFixClientConfig = {}) {
  const requests: TixFixTransportRequest[] = [];
  const respond = vi.fn<
    (request: TixFixTransportRequest) => TixFixTransportResponse
  >(() => ({ status: 200, body: {} }));
  const onInternalError = vi.fn<(error: unknown) => void>();
  const client = createTixFixClient({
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
          request.body?.["events"] as unknown as TixFixLogEventInput[],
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
  await Promise.all(clients.splice(0).map((client) => client.tixFixShutdown()));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("logging and delivery", () => {
  it("batches events after the flush interval", async () => {
    vi.useFakeTimers();
    const { client, requests, sentEvents } = startClient();
    client.tixFixLogEvent("first", { cartSize: 3, password: "hunter2" });
    client.tixFixLogEvent("second");
    expect(requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(requests).toHaveLength(1);
    expect(sentEvents()).toMatchObject([
      {
        kind: "custom",
        name: "first",
        data: { cartSize: 3, password: TIXFIX_REDACTED_VALUE },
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
    client.tixFixLogEvent("kept");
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
    client.tixFixLogEvent("refused");
    await client.tixFixFlush();
    await client.tixFixFlush();
    expect(requests).toHaveLength(1);
    expect(onInternalError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });

  it("keeps only the newest events when the buffer is full", async () => {
    const { client, sentEvents } = startClient({ maxBufferedEvents: 2 });
    for (const name of ["a", "b", "c"]) client.tixFixLogEvent(name);
    await client.tixFixFlush();
    expect(sentEvents().map((event) => event.name)).toEqual(["b", "c"]);
  });

  it("applies the host's scrubber and survives one that throws", async () => {
    const { client, sentEvents, onInternalError } = startClient({
      redact: (event) => {
        if (event.name === "broken") throw new Error("scrubber");
        return event.name === "dropped" ? null : event;
      },
    });
    for (const name of ["dropped", "broken", "kept", ""]) {
      client.tixFixLogEvent(name);
    }
    await client.tixFixFlush();
    expect(sentEvents().map((event) => event.name)).toEqual(["kept"]);
    expect(onInternalError).toHaveBeenCalledTimes(2);
  });

  it("hands events over when the page is hidden", () => {
    const { client, requests } = startClient();
    client.tixFixLogEvent("last words");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(requests).toMatchObject([
      {
        isPageClosing: true,
        body: {
          anonymousId: localStorage.getItem(TIXFIX_ANONYMOUS_ID_STORAGE_KEY),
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
    client.tixFixLogEvent("private mode");
    await client.tixFixFlush();
    expect(requests[0]?.headers[TIXFIX_ANONYMOUS_ID_HEADER]).toBeTruthy();
  });
});

describe("identity", () => {
  const readAnonymousId = () =>
    localStorage.getItem(TIXFIX_ANONYMOUS_ID_STORAGE_KEY);

  it("links once per user and starts afresh after a reset", async () => {
    const { client, paths } = startClient();
    const before = readAnonymousId();
    expect(await client.tixFixIdentifyUser("alice")).toBe(true);
    await client.tixFixIdentifyUser("alice");
    expect(paths()).toEqual(["/identity"]);
    await client.tixFixResetIdentity();
    expect(readAnonymousId()).not.toBe(before);
    await client.tixFixIdentifyUser("alice");
    expect(paths()).toEqual(["/identity", "/identity"]);
  });

  it("uses a new anonymous ID when the old one belongs to someone else", async () => {
    const { client, respond, requests } = startClient();
    respond.mockReturnValueOnce({
      status: 409,
      body: { error: { code: "conflict", message: "taken" } },
    });
    expect(await client.tixFixIdentifyUser("bob")).toBe(true);
    const [first, second] = requests.map(
      (request) => request.headers[TIXFIX_ANONYMOUS_ID_HEADER],
    );
    expect(second).not.toBe(first);
  });

  it("reports a failed link without rejecting", async () => {
    const { client, respond, onInternalError } = startClient();
    respond.mockReturnValue({ status: 403, body: null });
    expect(await client.tixFixIdentifyUser("alice")).toBe(false);
    expect(onInternalError).toHaveBeenCalledOnce();
  });
});

describe("tickets", () => {
  it("sends the log before the ticket and includes the environment", async () => {
    const { client, requests, paths } = startClient({
      environment: { release: "1.2.3" },
    });
    client.tixFixLogEvent("clicked pay");
    await client.tixFixSubmitTicket({ title: "Help", description: "Please" });
    expect(paths()).toEqual(["/log-events", "/tickets"]);
    expect(requests[1]?.body).toMatchObject({
      title: "Help",
      environment: { release: "1.2.3", page: "/" },
    });
  });

  it("builds list queries and ticket paths", async () => {
    const { client, paths } = startClient();
    await client.tixFixListTickets();
    await client.tixFixListTickets({
      statuses: ["open", "reopened"],
      tag: "a&b",
      pageSize: 5,
    });
    await client.tixFixGetTicket("a/b");
    await client.tixFixUpdateTicket("1", { status: "closed" });
    await client.tixFixAddComment("1", { body: "hi" });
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
    await expect(client.tixFixGetTicket("1")).rejects.toMatchObject({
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
    await client.tixFixFlush();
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
    await client.tixFixFlush();
    expect(paths()).toEqual(["/log-events"]);
    await client.tixFixReportError(new Error("explicit"));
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
    await fetch("/api/tixfix/log-events");
    await client.tixFixShutdown();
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
    await client.tixFixFlush();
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
      <div data-tixfix-ignore><button id="private">Diagnosis</button></div>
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
    await client.tixFixFlush();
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
    await client.tixFixFlush();
    expect(print).toHaveBeenCalledOnce();
    expect(sentEvents()).toMatchObject([
      { name: "error", data: { message: 'Failed {"code":7} Error: inner' } },
    ]);
  });

  it("removes its patches, unless another library wrapped them", async () => {
    const originalPushState = window.history.pushState;
    const first = startClient(only("navigation"));
    await first.client.tixFixShutdown();
    expect(window.history.pushState).toBe(originalPushState);

    const second = startClient(only("navigation"));
    const tixFixPushState = window.history.pushState;
    const otherLibrary: History["pushState"] = function (
      this: History,
      ...args
    ) {
      tixFixPushState.apply(this, args);
    };
    window.history.pushState = otherLibrary;
    await second.client.tixFixShutdown();
    const sentBefore = second.sentEvents().length;
    window.history.pushState(null, "", "/after");
    await second.client.tixFixFlush();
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
    const client = createTixFixClient({
      endpoint: "/support/",
      capture: SILENT_CAPTURE,
      getHeaders: () => ({ authorization: "Bearer test" }),
    });
    clients.push(client);
    expect(await client.tixFixListTickets()).toEqual({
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
    const client = createTixFixClient({ capture: SILENT_CAPTURE });
    clients.push(client);
    client.tixFixLogEvent("bye");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sendBeacon).toHaveBeenCalledWith(
      "/api/tixfix/log-events",
      expect.any(Blob),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, "sendBeacon");
  });
});
