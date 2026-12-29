import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createQuickTixGithubIssueSync,
  quickTixFormatGithubIssue,
  type QuickTixGithubIssueSyncConfig,
} from "../../src/integrations/github";
import {
  ALICE,
  createTestServer,
  SUPPORT,
} from "../server/quickTixServerTestKit";

const ISSUE_URL = "https://github.com/acme/shop/issues/7";
const TICKET_INPUT = {
  title: "Cart is broken",
  description: "It will not load",
};

const fetchMock = vi.fn<typeof fetch>();

function respondWith(body: unknown, status = 201) {
  fetchMock.mockImplementation(() =>
    Promise.resolve(Response.json(body, { status })),
  );
}

function createSyncedServer(
  overrides: Partial<QuickTixGithubIssueSyncConfig> = {},
) {
  const testServer = createTestServer();
  const sync = createQuickTixGithubIssueSync({
    server: testServer.server,
    owner: "acme",
    repository: "shop",
    token: "secret-token",
    ...overrides,
  });
  return { ...testServer, sync };
}

function readSentIssue() {
  const body = fetchMock.mock.calls[0]?.[1]?.body;
  return JSON.parse(body as string) as {
    title: string;
    body: string;
    labels?: string[];
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  respondWith({ html_url: ISSUE_URL });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createQuickTixGithubIssueSync", () => {
  it("opens an issue for a new ticket and stores its URL", async () => {
    const { server, onInternalError } = createSyncedServer({
      labels: ["support"],
    });
    const { ticketId } = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);

    const [url, request] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.github.com/repos/acme/shop/issues");
    expect(new Headers(request?.headers).get("authorization")).toBe(
      "Bearer secret-token",
    );
    expect(readSentIssue()).toMatchObject({
      title: TICKET_INPUT.title,
      labels: ["support"],
    });
    const { ticket } = await server.quickTixGetTicket(SUPPORT, ticketId);
    expect(ticket).toMatchObject({ externalIssueUrl: ISSUE_URL });
    expect(onInternalError).not.toHaveBeenCalled();
  });

  it("opens one issue for a repeated error", async () => {
    const { server } = createSyncedServer();
    const error = new Error("Boom");
    await server.quickTixCaptureServerError(error);
    await server.quickTixCaptureServerError(error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps user IDs out of the issue", async () => {
    const { server } = createSyncedServer();
    await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    expect(JSON.stringify(readSentIssue())).not.toContain("alice");
  });

  it("keeps secrets from error names out of the issue", async () => {
    const { server } = createSyncedServer();
    const error = new Error("synthetic");
    error.name = "token=s3cr3t";
    await server.quickTixCaptureServerError(error);
    expect(JSON.stringify(readSentIssue())).not.toContain("s3cr3t");
  });

  it.each([
    [
      "an error status",
      () => {
        respondWith({ message: "Bad" }, 401);
      },
    ],
    [
      "an answer without a URL",
      () => {
        respondWith({});
      },
    ],
    [
      "a network failure",
      () => fetchMock.mockRejectedValue(new TypeError("offline")),
    ],
  ])("keeps the ticket and reports %s", async (_, breakGithub) => {
    breakGithub();
    const { server, onInternalError } = createSyncedServer();
    const ticket = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    expect(ticket.externalIssueUrl).toBeNull();
    expect(onInternalError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "external_service_failure" }),
    );
    const [failure] = onInternalError.mock.calls[0] ?? [];
    expect(String(failure)).not.toContain("secret-token");
  });

  it("can retry a failed ticket and leaves synced tickets alone", async () => {
    respondWith({}, 500);
    const { server, sync } = createSyncedServer();
    const ticket = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    respondWith({ html_url: ISSUE_URL });
    await expect(sync.quickTixSyncTicketToGithub(ticket)).resolves.toBe(
      ISSUE_URL,
    );
    fetchMock.mockClear();
    const synced = { ...ticket, externalIssueUrl: ISSUE_URL };
    await expect(sync.quickTixSyncTicketToGithub(synced)).resolves.toBe(
      ISSUE_URL,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the issue when its URL cannot be stored", async () => {
    const { server, sync } = createSyncedServer();
    const ticket = await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    const unknownTicket = { ...ticket, ticketId: "missing" };
    await expect(
      sync.quickTixSyncTicketToGithub(unknownTicket),
    ).rejects.toThrow(ISSUE_URL);
  });

  it("skips tickets the host's formatter rejects", async () => {
    const { server } = createSyncedServer({ formatIssue: () => null });
    await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("supports GitHub Enterprise Server and stopping", async () => {
    const { server, sync } = createSyncedServer({
      apiUrl: "https://git.acme.test/api/v3/",
    });
    await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://git.acme.test/api/v3/repos/acme/shop/issues",
    );
    sync.quickTixStopGithubSync();
    await server.quickTixCreateTicket(ALICE, TICKET_INPUT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["owner", "repository", "token"])("requires %s", (setting) => {
    expect(() => createSyncedServer({ [setting]: " " })).toThrow(setting);
  });
});

describe("quickTixFormatGithubIssue", () => {
  it("fences user text that contains its own code fence", async () => {
    const { server } = createTestServer();
    const ticket = await server.quickTixCreateTicket(ALICE, {
      title: "Hello",
      description: "```\n@everyone\n```",
    });
    const { body } = quickTixFormatGithubIssue(ticket);
    expect(body.startsWith("````text\n```\n@everyone\n```\n````\n")).toBe(true);
  });
});
