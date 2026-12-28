# Writing a storage adapter

An adapter is an object that implements `QuickTixStorageAdapter`. QuickTix handles validation, access rules, redaction and grouping before it calls the adapter, so an adapter only reads and writes.

## Start here

```ts
import type { QuickTixStorageAdapter } from "quicktix";

import type { YourDatabase } from "./your-database";

export function createYourQuickTixAdapter(
  database: YourDatabase,
): Pick<QuickTixStorageAdapter, "quickTixGetTicket" | "quickTixInsertTicket"> {
  return {
    async quickTixGetTicket(ticketId) {
      return database.findTicket(ticketId);
    },
    async quickTixInsertTicket(ticket) {
      const wasInserted = await database.insertTicketIfUnique(ticket);
      return wasInserted ? "written" : "conflict";
    },
  };
}
```

A finished adapter returns the full `QuickTixStorageAdapter`. TypeScript lists the methods you still need.

## Rules for every method

- **Timestamps** are ISO 8601 UTC strings with milliseconds, both in and out. Convert them if your database uses another type.
- **Missing values** are `null`, never `undefined`.
- **Failures** should throw. QuickTix wraps them in a `QuickTixError` with the code `storage_failure`.
- **User IDs** must be compared exactly, including case.

## Methods

### Log events

| Method                                   | Must do                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `quickTixInsertLogEvents(events)`        | Store events, ignoring any `eventId` that already exists. Accept an empty list.                |
| `quickTixListLogEvents(query)`           | Return matches newest first, with ties by `eventId` descending. A `limit` of `null` means all. |
| `quickTixDeleteLogEventsBefore(cutoff)`  | Delete events strictly older than `cutoff`. Return how many.                                   |
| `quickTixDeleteLogEventsForScope(scope)` | Delete one person's events. Return how many.                                                   |

### Tickets

| Method                                       | Must do                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `quickTixInsertTicket(ticket)`               | Return `written`, or `conflict` if the `openFingerprint` is taken.                          |
| `quickTixGetTicket(ticketId)`                | Return the ticket or `null`.                                                                |
| `quickTixUpdateTicket(ticketId, changes)`    | Change only the given fields. Return `written`, `missing` or `conflict`.                    |
| `quickTixRecordTicketOccurrence(occurrence)` | Update the matching ticket in one atomic step. Return it, or `null`.                        |
| `quickTixListTickets(query)`                 | Apply every filter that is present. Order by `createdAt`, then `ticketId`, both descending. |
| `quickTixDeleteTicket(ticketId)`             | Delete the ticket and everything attached to it.                                            |

### Records attached to a ticket

Each has an insert method and a list method. Lists are oldest first.

| Record      | Insert                               | List                               |
| ----------- | ------------------------------------ | ---------------------------------- |
| Trail       | `quickTixInsertTicketTrailEvents`    | `quickTixListTicketTrailEvents`    |
| Comments    | `quickTixInsertTicketComment`        | `quickTixListTicketComments`       |
| Attachments | `quickTixInsertTicketAttachment`     | `quickTixListTicketAttachments`    |
| History     | `quickTixInsertTicketHistoryEntries` | `quickTixListTicketHistoryEntries` |

### Identity links

| Method                                       | Must do                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| `quickTixInsertIdentityLink(link)`           | Store the link unless the anonymous ID already has one. Return the stored link. |
| `quickTixListLinkedAnonymousIds(userId)`     | Return every anonymous ID linked to the user.                                   |
| `quickTixDeleteIdentityLinksForUser(userId)` | Delete the user's links.                                                        |

## The three parts that are easy to get wrong

### 1. The open fingerprint must be unique

`openFingerprint` holds a value while a ticket is active and is `null` once it is resolved or closed. Two tickets must never share the same value, but any number may be `null`. Use a unique constraint in the database. Checking first and inserting second is not enough, because two requests can pass the check together.

### 2. Recording an occurrence must be atomic

`quickTixRecordTicketOccurrence` adds one to `occurrenceCount`, sets `lastOccurredAt` and `updatedAt`, and adds the user to `affectedUserIds` if they are not there yet. Do it in one statement. Reading, changing and writing back loses counts.

### 3. Scopes have two conditions

A scope describes one person. A record matches when either is true:

- its user ID equals `scope.userId`, or
- it has **no** user ID, and its anonymous ID is in `scope.anonymousIds`.

The words "no user ID" matter. Without that check, someone who shares a browser could see another user's records. When `scope.userId` is `null`, only the second condition applies.

For tickets, compare `reporterUserId` and `reporterAnonymousId`.

## Page through tickets

`query.after` is the position of the last ticket already returned. Return only tickets that come after it in the sort order:

```sql
WHERE created_at < :createdAt
   OR (created_at = :createdAt AND ticket_id < :ticketId)
ORDER BY created_at DESC, ticket_id DESC
```

## Test it

The repository has a conformance suite that every built-in adapter passes. It is not part of the npm package, so copy `tests/adapters/quickTixAdapterConformance.ts` into your project and give it a function that returns an adapter for an empty database:

```ts
import { createYourQuickTixAdapter } from "./create-your-adapter";
import { describeQuickTixAdapterConformance } from "./quickTixAdapterConformance";
import { openEmptyDatabase } from "./your-database";

describeQuickTixAdapterConformance("Your database", async () =>
  createYourQuickTixAdapter(await openEmptyDatabase()),
);
```

The suite uses Vitest. Run it against a real database: a fake one cannot show whether the unique rule and the atomic update hold.
