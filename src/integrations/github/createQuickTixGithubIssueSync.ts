import { QUICKTIX_SYSTEM_CALLER, type QuickTixServer } from "../../server";
import { QUICKTIX_JSON_CONTENT_TYPE } from "../../shared/quickTixConstants";
import { QuickTixError } from "../../shared/QuickTixError";
import { quickTixIsPlainRecord } from "../../shared/quickTixJson";
import type { QuickTixTicket } from "../../shared/quickTixTypes";
import { quickTixFormatGithubIssue } from "./quickTixFormatGithubIssue";
import {
  QUICKTIX_GITHUB_API_VERSION,
  QUICKTIX_GITHUB_DEFAULT_API_URL,
  QUICKTIX_GITHUB_MAX_TITLE_LENGTH,
  QUICKTIX_GITHUB_REQUEST_TIMEOUT_MILLISECONDS,
} from "./quickTixGithubConstants";

export interface QuickTixGithubIssueContent {
  title: string;
  body: string;
  labels?: string[];
}

export interface QuickTixGithubIssueSyncConfig {
  server: QuickTixServer;
  /** The user or organisation that owns the repository. */
  owner: string;
  repository: string;
  /** A token allowed to write issues in the repository. Keep it server-side. */
  token: string;
  /** Labels for every issue, unless `formatIssue` returns its own. */
  labels?: string[];
  /** Replaces the default issue text. Return `null` to skip the ticket. */
  formatIssue?: (ticket: QuickTixTicket) => QuickTixGithubIssueContent | null;
  /** Set this for GitHub Enterprise Server. Default `https://api.github.com`. */
  apiUrl?: string;
}

export interface QuickTixGithubIssueSync {
  /**
   * Opens the issue for one ticket and returns its URL. Use it to retry a
   * failed sync. Tickets that already have an issue are left alone.
   */
  quickTixSyncTicketToGithub(ticket: QuickTixTicket): Promise<string | null>;
  /** Stops opening issues for new tickets. */
  quickTixStopGithubSync(): void;
}

/**
 * Opens a GitHub issue for every new ticket and stores the issue's URL on the
 * ticket as `externalIssueUrl`. Failures reach the server's `onInternalError`.
 */
export function createQuickTixGithubIssueSync(
  config: QuickTixGithubIssueSyncConfig,
): QuickTixGithubIssueSync {
  requireSettings(config);
  const syncTicket = (ticket: QuickTixTicket) => openIssue(config, ticket);
  const unsubscribe = config.server.quickTixOn(
    "ticketCreated",
    async ({ ticket }) => {
      await syncTicket(ticket);
    },
  );
  return {
    quickTixSyncTicketToGithub: syncTicket,
    quickTixStopGithubSync: unsubscribe,
  };
}

async function openIssue(
  config: QuickTixGithubIssueSyncConfig,
  ticket: QuickTixTicket,
): Promise<string | null> {
  if (ticket.externalIssueUrl !== null) return ticket.externalIssueUrl;
  const { formatIssue = quickTixFormatGithubIssue, server } = config;
  const content = formatIssue(ticket);
  if (content === null) return null;

  const externalIssueUrl = await requestIssue(config, content);
  try {
    await server.quickTixUpdateTicket(QUICKTIX_SYSTEM_CALLER, ticket.ticketId, {
      externalIssueUrl,
    });
  } catch (error) {
    throw new QuickTixError(
      "external_service_failure",
      `Opened ${externalIssueUrl} but could not store it on ticket ${ticket.ticketId}`,
      { cause: error },
    );
  }
  return externalIssueUrl;
}

async function requestIssue(
  config: QuickTixGithubIssueSyncConfig,
  content: QuickTixGithubIssueContent,
): Promise<string> {
  const response = await sendIssue(config, content);
  if (!response.ok) {
    throw githubFailure(`GitHub answered with status ${response.status}`);
  }
  const issue: unknown = await response.json().catch(() => null);
  if (quickTixIsPlainRecord(issue) && typeof issue["html_url"] === "string") {
    return issue["html_url"];
  }
  throw githubFailure("GitHub's answer did not contain an issue URL");
}

async function sendIssue(
  { apiUrl, owner, repository, token, labels }: QuickTixGithubIssueSyncConfig,
  content: QuickTixGithubIssueContent,
): Promise<Response> {
  const baseUrl = (apiUrl ?? QUICKTIX_GITHUB_DEFAULT_API_URL).replace(
    /\/+$/,
    "",
  );
  const path = [owner, repository].map(encodeURIComponent).join("/");
  try {
    return await fetch(`${baseUrl}/repos/${path}/issues`, {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "content-type": QUICKTIX_JSON_CONTENT_TYPE,
        "user-agent": "quicktix",
        "x-github-api-version": QUICKTIX_GITHUB_API_VERSION,
      },
      body: JSON.stringify({
        labels,
        ...content,
        title: content.title.slice(0, QUICKTIX_GITHUB_MAX_TITLE_LENGTH),
      }),
      signal: AbortSignal.timeout(QUICKTIX_GITHUB_REQUEST_TIMEOUT_MILLISECONDS),
    });
  } catch (error) {
    throw githubFailure("GitHub could not be reached", error);
  }
}

function githubFailure(message: string, cause?: unknown): QuickTixError {
  return new QuickTixError("external_service_failure", message, { cause });
}

function requireSettings(config: QuickTixGithubIssueSyncConfig): void {
  for (const setting of ["owner", "repository", "token"] as const) {
    const value: unknown = config[setting];
    if (typeof value === "string" && value.trim() !== "") continue;
    throw new QuickTixError(
      "invalid_configuration",
      `GitHub sync needs a non-empty ${setting}`,
    );
  }
}
