import { TIXFIX_SYSTEM_CALLER, type TixFixServer } from "../../server";
import {
  TIXFIX_GITHUB_API_VERSION,
  TIXFIX_GITHUB_DEFAULT_API_URL,
  TIXFIX_GITHUB_MAX_TITLE_LENGTH,
  TIXFIX_GITHUB_REQUEST_TIMEOUT_MILLISECONDS,
  TIXFIX_JSON_CONTENT_TYPE,
} from "../../shared/tixFixConstants";
import { TixFixError } from "../../shared/TixFixError";
import { tixFixIsPlainRecord } from "../../shared/tixFixJson";
import type { TixFixTicket } from "../../shared/tixFixTypes";
import { tixFixFormatGithubIssue } from "./tixFixFormatGithubIssue";

export interface TixFixGithubIssueContent {
  title: string;
  body: string;
  labels?: string[];
}

export interface TixFixGithubIssueSyncConfig {
  server: TixFixServer;
  /** The user or organisation that owns the repository. */
  owner: string;
  repository: string;
  /** A token allowed to write issues in the repository. Keep it server-side. */
  token: string;
  /** Labels for every issue, unless `formatIssue` returns its own. */
  labels?: string[];
  /** Replaces the default issue text. Return `null` to skip the ticket. */
  formatIssue?: (ticket: TixFixTicket) => TixFixGithubIssueContent | null;
  /** Set this for GitHub Enterprise Server. Default `https://api.github.com`. */
  apiUrl?: string;
}

export interface TixFixGithubIssueSync {
  /**
   * Opens the issue for one ticket and returns its URL. Use it to retry a
   * failed sync. Tickets that already have an issue are left alone.
   */
  tixFixSyncTicketToGithub(ticket: TixFixTicket): Promise<string | null>;
  /** Stops opening issues for new tickets. */
  tixFixStopGithubSync(): void;
}

/**
 * Opens a GitHub issue for every new ticket and stores the issue's URL on the
 * ticket as `externalIssueUrl`. Failures reach the server's `onInternalError`.
 */
export function createTixFixGithubIssueSync(
  config: TixFixGithubIssueSyncConfig,
): TixFixGithubIssueSync {
  requireSettings(config);
  const syncTicket = (ticket: TixFixTicket) => openIssue(config, ticket);
  const unsubscribe = config.server.tixFixOn(
    "ticketCreated",
    async ({ ticket }) => {
      await syncTicket(ticket);
    },
  );
  return {
    tixFixSyncTicketToGithub: syncTicket,
    tixFixStopGithubSync: unsubscribe,
  };
}

async function openIssue(
  config: TixFixGithubIssueSyncConfig,
  ticket: TixFixTicket,
): Promise<string | null> {
  if (ticket.externalIssueUrl !== null) return ticket.externalIssueUrl;
  const { formatIssue = tixFixFormatGithubIssue, server } = config;
  const content = formatIssue(ticket);
  if (content === null) return null;

  const externalIssueUrl = await requestIssue(config, content);
  try {
    await server.tixFixUpdateTicket(TIXFIX_SYSTEM_CALLER, ticket.ticketId, {
      externalIssueUrl,
    });
  } catch (error) {
    throw new TixFixError(
      "external_service_failure",
      `Opened ${externalIssueUrl} but could not store it on ticket ${ticket.ticketId}`,
      { cause: error },
    );
  }
  return externalIssueUrl;
}

async function requestIssue(
  config: TixFixGithubIssueSyncConfig,
  content: TixFixGithubIssueContent,
): Promise<string> {
  const response = await sendIssue(config, content);
  if (!response.ok) {
    throw githubFailure(`GitHub answered with status ${response.status}`);
  }
  const issue: unknown = await response.json().catch(() => null);
  if (tixFixIsPlainRecord(issue) && typeof issue["html_url"] === "string") {
    return issue["html_url"];
  }
  throw githubFailure("GitHub's answer did not contain an issue URL");
}

async function sendIssue(
  { apiUrl, owner, repository, token, labels }: TixFixGithubIssueSyncConfig,
  content: TixFixGithubIssueContent,
): Promise<Response> {
  const baseUrl = (apiUrl ?? TIXFIX_GITHUB_DEFAULT_API_URL).replace(/\/+$/, "");
  const path = [owner, repository].map(encodeURIComponent).join("/");
  try {
    return await fetch(`${baseUrl}/repos/${path}/issues`, {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "content-type": TIXFIX_JSON_CONTENT_TYPE,
        "user-agent": "tixfix",
        "x-github-api-version": TIXFIX_GITHUB_API_VERSION,
      },
      body: JSON.stringify({
        labels,
        ...content,
        title: content.title.slice(0, TIXFIX_GITHUB_MAX_TITLE_LENGTH),
      }),
      signal: AbortSignal.timeout(TIXFIX_GITHUB_REQUEST_TIMEOUT_MILLISECONDS),
    });
  } catch (error) {
    throw githubFailure("GitHub could not be reached", error);
  }
}

function githubFailure(message: string, cause?: unknown): TixFixError {
  return new TixFixError("external_service_failure", message, { cause });
}

function requireSettings(config: TixFixGithubIssueSyncConfig): void {
  for (const setting of ["owner", "repository", "token"] as const) {
    const value: unknown = config[setting];
    if (typeof value === "string" && value.trim() !== "") continue;
    throw new TixFixError(
      "invalid_configuration",
      `GitHub sync needs a non-empty ${setting}`,
    );
  }
}
