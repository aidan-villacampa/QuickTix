# Client SDK

The client runs in the browser. It records activity, sends it in batches and gives your interface methods for working with tickets.

```ts
import { createQuickTixClient } from "quicktix/client";

export const quickTixClient = createQuickTixClient({
  endpoint: "/api/quicktix",
  capture: { console: false },
  environment: { appVersion: "4.2.0" },
});
```

Create one client per page load. Outside a browser it records nothing.

## Configuration

Every option is optional.

| Option                      | Default         | Purpose                                                                 |
| --------------------------- | --------------- | ----------------------------------------------------------------------- |
| `endpoint`                  | `/api/quicktix` | Where the server handler is mounted.                                    |
| `capture`                   | Everything on   | Switches capture sources off. See below.                                |
| `autoTicketOnError`         | `true`          | Reports uncaught errors as tickets. When `false`, they are only logged. |
| `redact`                    | None            | Changes or drops each event before it is stored in the buffer.          |
| `environment`               | `{}`            | Extra detail for every ticket, such as the app version.                 |
| `getHeaders`                | None            | Extra request headers, such as an authorization token.                  |
| `transport`                 | `fetch`         | Replaces how requests are sent.                                         |
| `flushIntervalMilliseconds` | `5000`          | Delay before captured events are sent.                                  |
| `maxBufferedEvents`         | `500`           | Unsent events to keep while offline. The oldest are dropped first.      |
| `onInternalError`           | `console.warn`  | Receives failures inside QuickTix.                                      |

## What is captured

Set any of these to `false` inside `capture`.

| Source         | Records                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `errors`       | Uncaught errors and unhandled promise rejections.                                               |
| `network`      | `fetch` and `XMLHttpRequest` calls that fail or answer with status 400 and above.               |
| `navigation`   | The first page and every page change, including single-page routing.                            |
| `interactions` | Clicks, field changes and form submissions: which element was used, never what was typed.       |
| `console`      | `console.warn` and `console.error`.                                                             |
| `environment`  | One event with the page, browser, language, time zone, viewport, screen size and online status. |

Three rules always apply:

- **Field values are never read.** An interaction holds the element's tag, `id`, `name`, `type`, `role` and `data-testid`. Buttons and links also include up to 80 characters of their label.
- **URLs lose their query string and fragment.** Hash routes such as `#/settings` are kept.
- **Request and response bodies are never read.**

### Exclude an element

Add `data-quicktix-ignore` to stop recording interactions with an element and everything inside it. Use it where a button's label holds personal data.

```html
<section data-quicktix-ignore>
  <button>Call Maria Lopez</button>
</section>
```

## Identity

### `quickTixIdentifyUser(userId)`

Call it after login, and on page load when the user is already logged in. It links the browser's anonymous ID to the user, so activity from before login is included in their trail.

It never rejects. It resolves to `true` if the link was stored. The server checks the ID against `resolveCaller`, so the request must already carry the user's session.

### `quickTixResetIdentity()`

Call it on logout, while the session is still valid. It sends what is buffered, then gives the browser a new anonymous ID.

## Logging

### `quickTixLogEvent(name, data?)`

Adds an event to the user's log. It never throws.

```ts
import { quickTixClient } from "./quicktix-client";

quickTixClient.quickTixLogEvent("coupon_applied", {
  code: "SPRING",
  percent: 10,
});
```

Use stable names, and put the details in `data`. Values that JSON cannot represent are converted.

### `quickTixReportError(error)`

Reports an error you caught yourself. It never rejects.

```ts
import { quickTixClient } from "./quicktix-client";

export async function saveDraft(save: () => Promise<void>) {
  try {
    await save();
  } catch (error) {
    const { ticketId, grouped } =
      await quickTixClient.quickTixReportError(error);
    console.log(ticketId, grouped);
  }
}
```

`grouped` is `true` when the error was added to an existing ticket. `ticketId` is `null` when no ticket was opened. That happens when the server's `clientError` trigger is off, when reporting failed, or when the same error was already reported from this page in the last 60 seconds.

### `quickTixFlush()`

Sends buffered events now. You rarely need it, because submitting a ticket and reporting an error both do this first.

### `quickTixShutdown()`

Sends what is buffered, then removes every listener and restores patched browser methods.

## Tickets

These methods reject with a `QuickTixError` when something goes wrong, so your interface can respond.

| Method                                    | Result                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------- |
| `quickTixSubmitTicket(input)`             | The new ticket.                                                             |
| `quickTixListTickets(filter?)`            | One page of tickets, newest first.                                          |
| `quickTixGetTicket(ticketId)`             | The ticket with comments and attachments. Staff also get history and trail. |
| `quickTixUpdateTicket(ticketId, changes)` | The updated ticket. Users may only close or reopen their own.               |
| `quickTixAddComment(ticketId, input)`     | The new comment.                                                            |
| `quickTixAddAttachment(ticketId, input)`  | The new attachment record.                                                  |

"Staff" means a caller whose role is `support` or `developer`. [Server core](server-core.md#roles) lists what each role may do.

### Page through tickets

```ts
import type { QuickTixTicketPage } from "quicktix";

import { quickTixClient } from "./quicktix-client";

export async function loadAllTickets() {
  const tickets: QuickTixTicketPage["tickets"] = [];
  let cursor: string | undefined;
  do {
    const page = await quickTixClient.quickTixListTickets({
      pageSize: 50,
      ...(cursor && { cursor }),
    });
    tickets.push(...page.tickets);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return tickets;
}
```

Filters are `statuses`, `assigneeId`, `tag` and `reporterUserId`. The last one only works for staff. `pageSize` can be 1 to 100 and defaults to 25.

### Attach a file

Upload the file with your own code first, then record where it is.

```ts
import { quickTixClient } from "./quicktix-client";
import { uploadToYourStorage } from "./your-uploads";

export async function attachFile(ticketId: string, file: File) {
  const url = await uploadToYourStorage(file);
  return quickTixClient.quickTixAddAttachment(ticketId, {
    fileName: file.name,
    contentType: file.type || "application/octet-stream",
    sizeBytes: file.size,
    url,
  });
}
```

The URL must start with `http://`, `https://` or a single `/`.

## Handle errors

Check `code`, not `message`. Messages may change between versions.

| Code                | Meaning                                                       |
| ------------------- | ------------------------------------------------------------- |
| `invalid_input`     | A field is missing, too long or not allowed.                  |
| `forbidden`         | The caller's role does not allow this.                        |
| `not_found`         | The ticket does not exist or belongs to someone else.         |
| `conflict`          | Another open ticket already tracks the same error.            |
| `payload_too_large` | The request is over 1 MB.                                     |
| `storage_failure`   | The server could not reach its database.                      |
| `request_failed`    | The server could not be reached or gave an unexpected answer. |

## Send an authorization token

Cookies are sent automatically on the same origin. If your app uses tokens, add a header:

```ts
import { createQuickTixClient } from "quicktix/client";

import { getAccessToken } from "./your-auth";

export const quickTixClient = createQuickTixClient({
  getHeaders: async () => ({
    authorization: `Bearer ${await getAccessToken()}`,
  }),
});
```

When the page closes, QuickTix normally hands the last events to `navigator.sendBeacon`. Beacons cannot carry headers, so with `getHeaders` set it uses a `keepalive` request instead.

## Replace the transport

Provide `transport` to send requests in another way, for example to another origin with cookies. Return the status and parsed JSON body. Reject only when the network fails, because QuickTix then keeps the events and tries again.

```ts
import { createQuickTixClient } from "quicktix/client";

const API_URL = "https://api.example.com/quicktix";

export const quickTixClient = createQuickTixClient({
  endpoint: API_URL,
  transport: async ({ method, path, headers, body, isPageClosing }) => {
    const response = await fetch(API_URL + path, {
      method,
      credentials: "include",
      keepalive: isPageClosing,
      headers: {
        ...headers,
        ...(body && { "content-type": "application/json" }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  },
});
```

A cross-origin setup also needs CORS headers on your server. Allow the `content-type` and `x-quicktix-anonymous-id` headers.

## Redact events

The built-in redaction runs first. Your hook then receives each event and returns it, returns a changed copy, or returns `null` to drop it.

```ts
import { createQuickTixClient } from "quicktix/client";

export const quickTixClient = createQuickTixClient({
  redact: (event) => {
    if (event.name.startsWith("/admin")) return null;
    return event;
  },
});
```

Browser code can be tampered with, so put rules you depend on in the [server's `redact` hook](privacy-and-retention.md#add-your-own-redaction) too.

## Delivery

- Events are sent in batches of up to 50.
- After a network failure or a server fault, events are kept and retried with growing delays of up to 60 seconds.
- Each event has its own ID, so a retry never stores it twice.
- Buffered events live in memory. They are lost if the browser crashes or stays offline until the page closes.
