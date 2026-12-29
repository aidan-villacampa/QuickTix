# Proposal: separate incidents from tickets

Status: needs a decision. Nothing here is implemented. Covers QT-07 of the engineering audit.

## The problem

A repeated error is grouped into one ticket, and that ticket belongs to the first person who hit it. So today:

- Alice and Bob hit the same error and get the same ticket ID. Bob cannot open it.
- Alice can close it, although it tracks a problem that affects other people.
- Deleting Alice's data deletes the record for everyone.

One record serves two purposes: a customer's request, and a developer's view of a defect.

## The proposal

Keep tickets for requests that a person writes. Add **incidents** for errors.

|              | Ticket                           | Incident                                      |
| ------------ | -------------------------------- | --------------------------------------------- |
| Created by   | A person who asks for help       | An error, or staff                            |
| Owner        | The reporter                     | Staff                                         |
| Reporter may | Read, comment, close, reopen     | Nothing                                       |
| Grouping     | Never                            | By fingerprint                                |
| Holds        | Conversation, trail, attachments | Occurrence count, affected users, first trail |
| Linked to    | At most one incident             | Any number of tickets                         |

An error opens or updates an incident and does **not** open a ticket for the user. If the user then writes a ticket, it can name the incident through the ID that the error report returned. Staff can link the two later.

## Storage

Two new tables. Existing ones gain one nullable column.

- `quicktix_incidents`: `incident_id`, `title`, `description`, `status`, `priority`, `severity`, `origin`, `assignee_id`, `category`, `tags`, `fingerprint`, `open_fingerprint` (unique), `occurrence_count`, `environment`, `external_issue_url`, `created_at`, `updated_at`, `last_occurred_at`.
- `quicktix_incident_users`: `incident_id`, `user_id`, `first_occurred_at`, `last_occurred_at`. The primary key is both IDs. It replaces the growing `affected_user_ids` list.
- `quicktix_tickets.incident_id`: nullable.

Trail, comments and history need an owner of either kind. The simplest way is separate `quicktix_incident_trail_events`, `quicktix_incident_comments` and `quicktix_incident_history` tables with the same columns, so that deleting either kind still cascades.

## Deletion and export

- Deleting a user removes their row in `quicktix_incident_users`, and their copied trail events on any incident. The incident and its count stay.
- An incident's description is an error message and stack trace, which can hold personal data. It stays, after redaction. **This needs a legal view, not only a technical one.**
- An export lists the incidents that affected the user by ID, title and time, without staff notes or other users.

## Migration

1. Add the tables and the column. The running version ignores them.
2. Deploy a version that writes errors to incidents and reads both.
3. Copy every ticket with an error origin into an incident with the **same ID**, so that stored links and GitHub issues still match. Take the users from `affected_user_ids`.
4. Delete the copied tickets once the counts match.

Step 3 must run in batches and be safe to repeat.

## API compatibility

- `POST /error-reports` keeps answering `{ ticketId, grouped }` for one minor version, with `incidentId` beside it. Both hold the same value.
- `quickTixListTickets` stops returning error tickets. This is the breaking part. Staff screens need `quickTixListIncidents`.
- The hooks `ticketCreated` and `ticketRecurred` stop firing for errors. `incidentOpened` and `incidentRecurred` replace them.

It therefore belongs in a release that is allowed to break, such as 0.2.0.

## A smaller step

If the full change has to wait, users could lose the right to close or reopen tickets with an error origin. That fixes one of the three problems without touching storage, but Bob still cannot see his report and deletion still removes shared records.

## Decisions needed

1. Should users see anything about an error that affected them, or only the tickets they write?
2. May an incident outlive the deletion of the first person who hit it?
3. Is a breaking release acceptable, or must both models run side by side?

## How it would be tested

- A user cannot read or change an incident, whether or not they were affected.
- Two users with the same error produce one incident, a count of two and two affected users.
- Deleting one user leaves the incident, its count and the other user in place.
- The migration gives the same result when it runs twice or is interrupted.
