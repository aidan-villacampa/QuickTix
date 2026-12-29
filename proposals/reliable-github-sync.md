# Proposal: reliable and private GitHub sync

Status: needs a decision. Nothing here is implemented. Covers QT-11 of the engineering audit.

## The problem

The sync runs inside the request that creates the ticket.

- The user waits for GitHub, for up to 10 seconds.
- If GitHub creates the issue but storing its URL fails, a retry creates a second issue.
- A failure is reported once and never tried again.
- By default the issue contains the ticket's title and description, which may be private. A public repository would publish them.

## The proposal

### 1. Run outside the request

QuickTix starts no timers and hosts no service, so the app has to run the work. Offer two ways:

- **An `enqueue` option.** The listener calls `enqueue({ ticketId })` and returns. The app puts it on the queue it already has, and its worker calls `quickTixSyncTicket(ticketId)`.
- **A sweep.** `quickTixSyncPendingTickets({ limit })` finds tickets without an `external_issue_url` and syncs them. The app runs it on a schedule, like the log purge. The ticket itself is the record of outstanding work, so nothing is lost if the process stops.

The sweep alone is enough for most apps. It needs a new filter for tickets without an issue, and a start date so that switching it on does not export old tickets.

### 2. Never create an issue twice

GitHub has no idempotency key for issues, so the sync has to look first.

1. Write a hidden marker into each issue body: `<!-- quicktix:TICKET_ID -->`.
2. Before a retry, list recent issues with the sync's label and look for the marker. Listing is up to date sooner than search, which can lag behind.
3. If an issue has the marker, store its URL and stop.
4. Store the URL only if it is still empty, using the atomic update that tickets already have. If another worker was first, close the extra issue as a duplicate.

Two workers can still create two issues at the same moment. Step 4 makes this visible and cleans it up. Only a lock could prevent it, which means a claim column on the ticket.

### 3. Send little by default

|                 | Today | Proposed default            |
| --------------- | ----- | --------------------------- |
| Ticket ID       | Yes   | Yes                         |
| Priority        | Yes   | Yes                         |
| Title           | Yes   | "Ticket" and the origin     |
| Description     | Yes   | Only if `includeText` is on |
| Link to the app | No    | If `ticketUrl` is given     |

Apps that want the text switch on `includeText`, or keep using their own format function. This changes what existing users see, so it needs a release note.

### 4. Retries

- Try again after network failures, status 429 and status 5xx. Respect `retry-after`.
- Do not try again after 401, 403, 404 or 422. Report these, because someone has to fix the setup.
- Give up after a set number of attempts. Counting them across restarts needs a column, or the app's own queue.

## Decisions needed

1. Is the sweep enough, or should `enqueue` be in the first version too?
2. May the default change to leave out titles and descriptions?
3. Is an occasional duplicate that is closed automatically acceptable, or is a claim column worth a migration?

## How it would be tested

All with a stand-in for GitHub, never the real one:

- GitHub succeeds and storing the URL fails. The next run finds the issue and creates no second one.
- Two runs at the same time leave one open issue.
- A 429 is tried again after the given delay. A 422 is not.
- By default, neither the title nor the description leaves the app.
