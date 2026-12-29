// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createQuickTixMemoryAdapter } from "../../src/adapters/memory";
import { createQuickTixClient, type QuickTixTransport } from "../../src/client";
import { createQuickTixServer } from "../../src/server";

const SILENT_CAPTURE = {
  errors: false,
  network: false,
  navigation: false,
  interactions: false,
  console: false,
  environment: false,
};
const TICKET_INPUT = { title: "Help", description: "Please" };

/** One browser, whose tabs share a session cookie and `localStorage`. */
function openBrowser() {
  const session: { userId: string | null; isOnline: boolean } = {
    userId: null,
    isOnline: true,
  };
  const storage = createQuickTixMemoryAdapter();
  const server = createQuickTixServer({
    storage,
    resolveCaller: () =>
      session.userId === null ? null : { userId: session.userId, role: "user" },
  });
  const transport: QuickTixTransport = async (request) => {
    if (!session.isOnline) throw new TypeError("offline");
    const response = await server.quickTixHandleRequest(
      new Request(`https://app.example.com/api/quicktix${request.path}`, {
        method: request.method,
        headers: {
          ...request.headers,
          ...(request.body && { "content-type": "application/json" }),
        },
        ...(request.body && { body: JSON.stringify(request.body) }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const openTab = () =>
    createQuickTixClient({
      capture: SILENT_CAPTURE,
      onInternalError: vi.fn(),
      transport,
    });
  const listEventNames = async (userId: string) => {
    const events = await storage.quickTixListLogEvents({
      scope: { userId, anonymousIds: [] },
      occurredSince: null,
      limit: null,
    });
    return events.map((event) => event.name);
  };
  return { session, openTab, listEventNames };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("client and server together", () => {
  it("never stores one user's events under another", async () => {
    const { session, openTab, listEventNames } = openBrowser();
    const tab = openTab();
    session.userId = "alice";
    await tab.quickTixIdentifyUser("alice");
    session.isOnline = false;
    tab.quickTixLogEvent("alice_private_event");
    await tab.quickTixFlush();

    // The session changes before the page hears about it.
    session.isOnline = true;
    session.userId = "bob";
    await tab.quickTixFlush();
    await tab.quickTixIdentifyUser("bob");
    tab.quickTixLogEvent("bob_event");
    await tab.quickTixFlush();
    expect(await listEventNames("bob")).toEqual(["bob_event"]);
  });

  it("closes earlier tickets to every tab after a logout", async () => {
    const { session, openTab } = openBrowser();
    const tabA = openTab();
    const tabB = openTab();
    const { ticketId } = await tabB.quickTixSubmitTicket(TICKET_INPUT);
    expect((await tabB.quickTixGetTicket(ticketId)).ticket.title).toBe("Help");

    session.userId = "alice";
    await tabA.quickTixIdentifyUser("alice");
    expect((await tabA.quickTixGetTicket(ticketId)).ticket.title).toBe("Help");
    await tabA.quickTixResetIdentity();
    session.userId = null;

    for (const tab of [tabA, tabB, openTab()]) {
      await expect(tab.quickTixGetTicket(ticketId)).rejects.toMatchObject({
        code: "not_found",
      });
    }
  });
});
