# Privacy and retention

QuickTix records what people do in your app, and that is personal data in many countries. This page explains what is stored and how to limit it. It is not legal advice.

## What is never recorded

- Text typed into fields
- Request and response bodies
- Query strings, and fragments that are not routes

## What may contain personal data

- Titles, descriptions and comments that users write
- Error messages, stack traces and console output
- Labels of the buttons and links that users click
- Page paths, such as `/patients/1234`
- The browser's user agent, language and time zone
- Anything you pass to `quickTixLogEvent`

## Built-in redaction

QuickTix replaces these with `[REDACTED]`:

- Values whose key looks sensitive, such as `password`, `token`, `secret`, `apiKey`, `cookie`, `cardNumber` or `ssn`
- Text such as `password=...` and `token: ...`
- JSON Web Tokens, and `Bearer` and `Basic` credentials
- Payment card numbers

It runs in the browser before an event is sent, and again on the server. It covers log events, errors, environment details, comments, and every free-text field of a ticket: title, description, category, tags and attachment names, on creation and when they change later. URLs and IDs are stored as given.

Redaction works by pattern, so it will miss things. It does not look for names, email addresses, phone numbers or postal addresses.

## Add your own redaction

The server's `redact` hook sees every log event before it is stored. Return the event, a changed copy, or `null` to drop it.

```ts
import type { QuickTixRedactHook } from "quicktix";

const EMAIL_ADDRESS = /[^\s@"]+@[^\s@"]+\.[^\s@"]+/g;

export const redact: QuickTixRedactHook = (event) => {
  if (event.kind === "console") return null;
  const data = JSON.stringify(event.data).replace(EMAIL_ADDRESS, "[EMAIL]");
  return {
    ...event,
    name: event.name.replace(EMAIL_ADDRESS, "[EMAIL]"),
    data: JSON.parse(data) as typeof event.data,
  };
};
```

Pass it to `createQuickTixServer({ redact })`. If the hook throws, the batch is not stored.

That hook covers log events only. For tickets, comments, attachments and errors, use `redactText`. It receives one piece of text at a time and returns what to store:

```ts
import type { QuickTixTextRedactor } from "quicktix";

const EMAIL_ADDRESS = /[^\s@"]+@[^\s@"]+\.[^\s@"]+/g;

export const redactText: QuickTixTextRedactor = (text) =>
  text.replace(EMAIL_ADDRESS, "[EMAIL]");
```

Pass it to `createQuickTixServer({ redactText })`. If it throws, nothing is stored.

## Reduce what you collect

- Switch off [capture sources](client-sdk.md#what-is-captured) you do not need.
- Mark sensitive areas with `data-quicktix-ignore`.
- Create the client only after the user agrees, if your rules need consent.
- Shorten `lookback.maxAgeMinutes` and `retention.logDays`.

## The anonymous ID

Each browser gets a random ID, kept in `localStorage` under `quicktix:anonymous-id`. A session ID is kept in `sessionStorage` under `quicktix:session-id`. QuickTix sets no cookies.

For logged-out visitors, the anonymous ID works like a password: whoever has it can read the tickets that visitor submitted. Do not log it or put it in a URL. Call `quickTixResetIdentity` on logout, so that the next person on the same computer gets a new one.

Once a visitor logs in and their anonymous ID is linked, the ID alone no longer gives access to anything. Their tickets can then be read only while they are logged in. An ID that is never linked does not expire. Its tickets stay readable to whoever holds it until they are deleted.

## Delete old logs

Logs older than `retention.logDays` are deleted only when you call `quickTixPurgeExpiredLogs`. QuickTix does not run it for you. Run it daily from a scheduled job:

```ts
import { quickTixServer } from "./quicktix-server";

const deletedCount = await quickTixServer.quickTixPurgeExpiredLogs();
console.log(`Deleted ${deletedCount} expired log events`);
```

This does not touch tickets. A ticket and its trail stay until the ticket is deleted.

## Export one user's data

```ts
import { quickTixServer } from "./quicktix-server";

export async function exportSupportData(userId: string) {
  return quickTixServer.quickTixExportUserData(userId);
}
```

The export holds the user's logs, their linked anonymous IDs, and the tickets they reported with public comments, attachments and trails. Internal notes are left out.

## Delete one user's data

```ts
import { quickTixServer } from "./quicktix-server";

export async function deleteSupportData(userId: string) {
  return quickTixServer.quickTixDeleteUserData(userId);
}
```

This permanently deletes the user's logs, the tickets they reported and their identity links. It also removes them from the affected users of other tickets. If it is interrupted, run it again.

Some things need separate handling:

- **Error tickets they were first to hit** are deleted too, even if the error affected other people.
- **Comments they wrote on other people's tickets** stay, as do history entries with their ID. This mostly concerns staff.
- **Files, GitHub issues and database backups** are outside QuickTix. Delete those yourself.

Neither method checks who is calling. Confirm the person's identity and rights first.
