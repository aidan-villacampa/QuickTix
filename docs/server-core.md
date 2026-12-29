# Server core

The server core receives activity from browsers, manages tickets and enforces access. Create one server and reuse it.

```ts
import { createQuickTixServer } from "quicktix/server";

import { resolveQuickTixCaller, storage } from "./your-app";

export const quickTixServer = createQuickTixServer({
  storage,
  resolveCaller: resolveQuickTixCaller,
  triggers: { clientError: true, serverError: true, userSubmitted: true },
  lookback: { maxEvents: 200, maxAgeMinutes: 30 },
  retention: { logDays: 30 },
});
```

## Configuration

| Option                   | Default         | Purpose                                                                     |
| ------------------------ | --------------- | --------------------------------------------------------------------------- |
| `storage`                | Required        | A [storage adapter](storage-adapters.md).                                   |
| `resolveCaller`          | Required        | Identifies the caller from your own session or token.                       |
| `basePath`               | `/api/quicktix` | The path the handler is mounted at.                                         |
| `triggers.userSubmitted` | `true`          | Accepts tickets from users. When `false`, submitting one gives `forbidden`. |
| `triggers.clientError`   | `true`          | Opens tickets from browser errors.                                          |
| `triggers.serverError`   | `true`          | Opens tickets from `quickTixCaptureServerError`.                            |
| `lookback.maxEvents`     | `200`           | Most events copied onto a new ticket. `0` turns the trail off.              |
| `lookback.maxAgeMinutes` | `30`            | Oldest event copied onto a new ticket.                                      |
| `retention.logDays`      | `30`            | Days to keep logs, or `null` to keep them forever.                          |
| `redact`                 | None            | Changes or drops each log event before it is stored.                        |
| `redactText`             | None            | Changes the free text of tickets, comments, attachments and errors.         |
| `admitRequest`           | None            | Refuses HTTP requests, for example to limit their rate.                     |
| `onInternalError`        | `console.error` | Receives failures QuickTix contains, such as a failing event listener.      |
| `clock`                  | System time     | Supplies the current time. Useful in tests.                                 |

Switching off an error trigger stops tickets, not logging. The errors still appear in the user's trail.

## Callers

Every ticket method takes a caller first. QuickTix decides access from these three fields:

```ts
import type { QuickTixCaller } from "quicktix/server";

export const caller: QuickTixCaller = {
  userId: "user_123",
  anonymousId: null,
  role: "user",
};
```

For HTTP requests, QuickTix builds the caller from `resolveCaller` and the anonymous ID header. When you call methods yourself, build it from data you trust.

For jobs and integrations with no user, use `QUICKTIX_SYSTEM_CALLER`. It has full access, so never use it to answer a user's request.

## Roles

| Action                        | `user`              | `support` and `developer` |
| ----------------------------- | ------------------- | ------------------------- |
| Submit a ticket               | Yes                 | Yes                       |
| List and read tickets         | Their own           | All                       |
| Read the trail and history    | No                  | Yes                       |
| Read and write internal notes | No                  | Yes                       |
| Comment and attach files      | On their own        | On all                    |
| Change status                 | Close or reopen own | Any allowed change        |
| Change anything else          | No                  | Yes                       |

`support` and `developer` have the same access. The separate names let you tell them apart in history and comments. A ticket the caller may not see is reported as `not_found`, so its existence is not revealed.

Users never receive the fields `fingerprint`, `openFingerprint`, `affectedUserIds` and `externalIssueUrl`.

## Tickets

```ts
import { QUICKTIX_SYSTEM_CALLER } from "quicktix/server";

import { quickTixServer } from "./quicktix-server";

export async function escalate(ticketId: string) {
  await quickTixServer.quickTixUpdateTicket(QUICKTIX_SYSTEM_CALLER, ticketId, {
    status: "in_progress",
    priority: "urgent",
    assigneeId: "dev_7",
    tags: ["payments"],
  });
  await quickTixServer.quickTixAddComment(QUICKTIX_SYSTEM_CALLER, ticketId, {
    body: "Escalated by the payments monitor.",
    visibility: "internal",
  });
}
```

| Method                                            | Purpose                                              |
| ------------------------------------------------- | ---------------------------------------------------- |
| `quickTixCreateTicket(caller, input)`             | Creates a user-submitted ticket.                     |
| `quickTixGetTicket(caller, ticketId)`             | Reads one ticket with everything the caller may see. |
| `quickTixListTickets(caller, filter?)`            | Reads one page of tickets, newest first.             |
| `quickTixUpdateTicket(caller, ticketId, changes)` | Changes a ticket and records its history.            |
| `quickTixAddComment(caller, ticketId, input)`     | Adds a public comment or an internal note.           |
| `quickTixAddAttachment(caller, ticketId, input)`  | Records a file you have already stored.              |

Fields that can change are `title`, `status`, `priority`, `severity`, `assigneeId`, `category`, `tags` and `externalIssueUrl`. Unknown fields are rejected.

- **Priority:** `low`, `normal`, `high` or `urgent`. How soon to act.
- **Severity:** `minor`, `major` or `critical`. How bad the problem is.
- **Defaults:** submitted tickets start as `normal` and `minor`, error tickets as `normal` and `major`.

A change and its history are stored together or not at all. If the ticket changes in the meantime, QuickTix reads it again and checks the request against the new values. If that keeps happening, you get `conflict`.

Comments and attachments accept a `commentId` or `attachmentId`, which makes them [safe to send again](client-sdk.md#send-a-comment-or-attachment-again).

A new ticket is stored first, then its trail and its first history entry. If one of those fails, the ticket stays and `onInternalError` receives the error. The trail is not copied later, but the events remain in the log until they expire.

### Status changes

| From          | To                                  |
| ------------- | ----------------------------------- |
| `open`        | `in_progress`, `resolved`, `closed` |
| `in_progress` | `open`, `resolved`, `closed`        |
| `resolved`    | `closed`, `reopened`                |
| `closed`      | `reopened`                          |
| `reopened`    | `in_progress`, `resolved`, `closed` |

Any other change gives `invalid_input`. The rule is checked against the ticket as it is when the change is written, so two people cannot both move it from the same status. Import `QUICKTIX_STATUS_TRANSITIONS` from `quicktix/server` to show only the valid choices in your interface.

## Report server errors

```ts
import { quickTixServer } from "./quicktix-server";

export async function runJob(userId: string, job: () => Promise<void>) {
  try {
    await job();
  } catch (error) {
    await quickTixServer.quickTixCaptureServerError(error, {
      userId,
      environment: { job: "send-invoices" },
    });
    throw error;
  }
}
```

`quickTixCaptureServerError` never rejects, so it cannot hide the original error. Pass `userId` when you know it: without one, the ticket has no trail.

## Duplicate errors

QuickTix builds a fingerprint from an error's name, its message and the top three stack frames. IDs, numbers, line positions, origins and build hashes are removed first, so the same bug matches across users and releases.

- If an open ticket has the same fingerprint, its `occurrenceCount` goes up and the user is added to `affectedUserIds`.
- If the earlier ticket is resolved or closed, a new ticket opens.
- If you then reopen the earlier ticket, you get `conflict`, because only one active ticket may track an error.

Only the first occurrence's trail is kept on the ticket. User-submitted tickets are never grouped.

Minified code can change function names between releases, which may split one bug into two tickets.

## Log events from the server

Add server-side activity to a user's trail. A batch can hold up to 200 events.

```ts
import { randomUUID } from "node:crypto";

import { quickTixServer } from "./quicktix-server";

export async function logPayment(userId: string, amount: number) {
  await quickTixServer.quickTixRecordLogEvents(
    { userId, anonymousId: null, role: "user" },
    [
      {
        eventId: randomUUID(),
        sessionId: null,
        kind: "custom",
        name: "payment_received",
        data: { amount },
        occurredAt: new Date().toISOString(),
      },
    ],
  );
}
```

## Other methods

| Method                            | Purpose                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `quickTixHandleRequest(request)`  | Answers one web `Request`. See the [HTTP API](http-api.md).                         |
| `quickTixOn(eventName, listener)` | Subscribes to an [event](event-reference.md). Returns a function that unsubscribes. |
| `quickTixLinkIdentity(caller)`    | Links the caller's anonymous ID to their user ID.                                   |
| `quickTixPurgeExpiredLogs()`      | [Deletes old logs](privacy-and-retention.md#delete-old-logs).                       |
| `quickTixExportUserData(userId)`  | [Exports one user's data](privacy-and-retention.md#export-one-users-data).          |
| `quickTixDeleteUserData(userId)`  | [Deletes one user's data](privacy-and-retention.md#delete-one-users-data).          |

The export and deletion methods do not check a role. Decide who may call them before you expose them.

## Errors

Methods reject with a `QuickTixError`, which has a `code` and a matching `httpStatus`. Over HTTP, server faults are sent to `onInternalError` and callers see only a general message.

## Limit how many requests arrive

QuickTix limits the size of each request, not how many arrive. Anyone can reach the log and error routes without logging in, so put a limit in front of them. `admitRequest` runs before the body is read. Return `false` to answer with status 429.

```ts
import { createQuickTixServer } from "quicktix/server";

import { resolveQuickTixCaller, storage } from "./your-app";
import { rateLimiter } from "./your-rate-limiter";

export const quickTixServer = createQuickTixServer({
  storage,
  resolveCaller: resolveQuickTixCaller,
  admitRequest: (request) =>
    rateLimiter.allow(request.headers.get("x-client-address") ?? "unknown"),
});
```

Use an address that your own proxy sets. A header the caller can choose does not limit anyone.

## Your responsibilities

- **Rate limiting:** see [above](#limit-how-many-requests-arrive).
- **Separate customers:** staff see every ticket in the installation. If your app serves several organisations whose staff must not see each other's tickets, give each its own database or schema.
- **CORS:** QuickTix sends no CORS headers. Add them if your frontend is on another origin.
- **Schedules:** QuickTix starts no timers on the server.
