# GitHub sync

The GitHub sync opens an issue for every new ticket and saves the issue's URL on the ticket as `externalIssueUrl`. It works in one direction: closing the issue does not change the ticket.

## Set it up

1. In GitHub, create a fine-grained personal access token. Limit it to one repository, and give it **Issues: Read and write**.
2. Store the token as a secret on your server.
3. Connect the sync once, where you create the server.

```ts
import { createQuickTixGithubIssueSync } from "quicktix/integrations/github";

import { quickTixServer } from "./quicktix-server";

export const githubSync = createQuickTixGithubIssueSync({
  server: quickTixServer,
  owner: "your-organisation",
  repository: "your-app",
  token: process.env.GITHUB_TOKEN ?? "",
  labels: ["support"],
});
```

A repeated error is added to its existing ticket, so it does not open a second issue.

## Configuration

| Option        | Required | Purpose                                                                                 |
| ------------- | -------- | --------------------------------------------------------------------------------------- |
| `server`      | Yes      | Your QuickTix server.                                                                   |
| `owner`       | Yes      | The user or organisation that owns the repository.                                      |
| `repository`  | Yes      | The repository's name.                                                                  |
| `token`       | Yes      | A token that may write issues.                                                          |
| `labels`      | No       | Labels for every issue.                                                                 |
| `formatIssue` | No       | Writes the issue text yourself, or returns `null` to skip a ticket.                     |
| `apiUrl`      | No       | The API address for GitHub Enterprise Server, such as `https://git.example.com/api/v3`. |

## What the issue contains

The default issue has the ticket's title, description, ID, origin, priority and severity. It leaves out user IDs, environment details and the trail.

::: warning Public repositories
The title and description are the user's own words or an error's stack trace. Both can hold personal data that redaction missed. For a public repository, use `formatIssue` to leave them out.
:::

The description goes in a code block, so user text cannot mention people or link to other issues.

## Choose what to sync

```ts
import { createQuickTixGithubIssueSync } from "quicktix/integrations/github";

import { quickTixServer } from "./quicktix-server";

export const githubSync = createQuickTixGithubIssueSync({
  server: quickTixServer,
  owner: "your-organisation",
  repository: "your-app",
  token: process.env.GITHUB_TOKEN ?? "",
  formatIssue: (ticket) => {
    if (ticket.origin === "user_submitted") return null;
    return {
      title: `[${ticket.severity}] Error ${ticket.ticketId}`,
      body: `https://admin.example.com/tickets/${ticket.ticketId}`,
      labels: ["bug", ticket.severity],
    };
  },
});
```

To add to the default text instead of replacing it, call `quickTixFormatGithubIssue(ticket)` from the same import.

## When GitHub fails

The ticket is always saved first. If GitHub cannot be reached or refuses the request, the ticket stays without an issue, and `onInternalError` receives a `QuickTixError` with the code `external_service_failure`. QuickTix does not retry by itself.

To try again:

```ts
import type { QuickTixTicket } from "quicktix";

import { githubSync } from "./quicktix-github";

export async function retryIssue(ticket: QuickTixTicket) {
  return githubSync.quickTixSyncTicketToGithub(ticket);
}
```

It returns the issue's URL. A ticket that already has one is left alone.

The sync runs before the user's request is answered, and gives up after 10 seconds. Call `githubSync.quickTixStopGithubSync()` to disconnect it.
