# Data schema

QuickTix uses seven tables, or seven collections in MongoDB. This page uses the SQL column names. In TypeScript, Prisma, Drizzle and MongoDB the same fields are written in camel case: `reporter_user_id` becomes `reporterUserId`.

Timestamps are `timestamptz` in PostgreSQL, ISO 8601 text in MySQL and dates in MongoDB. The QuickTix API always gives you ISO 8601 UTC strings.

## Relationships

- One row in `quicktix_tickets` has many trail events, comments, attachments and history entries. Deleting the ticket deletes them.
- `quicktix_log_events` stands alone. A trail holds copies of log events, so it survives when the logs expire.
- `quicktix_identity_links` connects anonymous IDs to user IDs.
- No table has a foreign key to your own user table. User IDs are stored as text.

## `quicktix_log_events`

One row per recorded event.

| Column         | Type           | Notes                                                             |
| -------------- | -------------- | ----------------------------------------------------------------- |
| `event_id`     | Text           | Primary key. Set by the sender, so retries are safe.              |
| `user_id`      | Text, nullable | Your user ID. Null when the visitor was logged out.               |
| `anonymous_id` | Text, nullable | The browser's anonymous ID.                                       |
| `session_id`   | Text, nullable | One browser tab's session.                                        |
| `kind`         | Text           | One of the [log event kinds](event-reference.md#log-event-kinds). |
| `name`         | Text           | What happened.                                                    |
| `data`         | JSON           | Details of the event.                                             |
| `occurred_at`  | Timestamp      | When it happened, corrected for wrong device clocks.              |

## `quicktix_tickets`

| Column                  | Type           | Notes                                                       |
| ----------------------- | -------------- | ----------------------------------------------------------- |
| `ticket_id`             | Text           | Primary key.                                                |
| `title`                 | Text           | Up to 300 characters.                                       |
| `description`           | Text           | The user's words, or the error's stack trace.               |
| `status`                | Text           | `open`, `in_progress`, `resolved`, `closed` or `reopened`.  |
| `priority`              | Text           | `low`, `normal`, `high` or `urgent`.                        |
| `severity`              | Text           | `minor`, `major` or `critical`.                             |
| `origin`                | Text           | `user_submitted`, `client_error` or `server_error`.         |
| `reporter_user_id`      | Text, nullable | Who reported it, or the first person to hit the error.      |
| `reporter_anonymous_id` | Text, nullable | The reporter's anonymous ID.                                |
| `assignee_id`           | Text, nullable | Your ID for the person working on it.                       |
| `category`              | Text, nullable | Any label you choose.                                       |
| `tags`                  | JSON list      | Up to 50 tags.                                              |
| `fingerprint`           | Text, nullable | Hash of the error. Null for submitted tickets.              |
| `open_fingerprint`      | Text, nullable | Same as `fingerprint` while active, otherwise null. Unique. |
| `occurrence_count`      | Integer        | How often the error has happened.                           |
| `affected_user_ids`     | JSON list      | Every logged-in user who hit the error.                     |
| `environment`           | JSON           | Browser details and anything you add.                       |
| `external_issue_url`    | Text, nullable | The linked GitHub issue or other tracker.                   |
| `created_at`            | Timestamp      |                                                             |
| `updated_at`            | Timestamp      | Last field change or repeated error.                        |
| `last_occurred_at`      | Timestamp      | When the error last happened.                               |

## `quicktix_ticket_trail_events`

The look-back trail. It has the same columns as `quicktix_log_events`, plus `ticket_id`. The primary key is `ticket_id` and `event_id` together.

## `quicktix_ticket_comments`

| Column        | Type           | Notes                                             |
| ------------- | -------------- | ------------------------------------------------- |
| `comment_id`  | Text           | Primary key.                                      |
| `ticket_id`   | Text           | The ticket.                                       |
| `author_id`   | Text, nullable | Null for logged-out visitors and system comments. |
| `author_role` | Text           | `user`, `support` or `developer`.                 |
| `body`        | Text           | Up to 20,000 characters.                          |
| `visibility`  | Text           | `public`, or `internal` for staff only.           |
| `created_at`  | Timestamp      |                                                   |

## `quicktix_ticket_attachments`

| Column           | Type           | Notes                                               |
| ---------------- | -------------- | --------------------------------------------------- |
| `attachment_id`  | Text           | Primary key.                                        |
| `ticket_id`      | Text           | The ticket.                                         |
| `file_name`      | Text           |                                                     |
| `content_type`   | Text           | As given by the caller. QuickTix does not check it. |
| `size_bytes`     | Integer        |                                                     |
| `url`            | Text           | Where your app stored the file.                     |
| `uploaded_by_id` | Text, nullable |                                                     |
| `created_at`     | Timestamp      |                                                     |

## `quicktix_ticket_history`

One row per change.

| Column           | Type           | Notes                                                                  |
| ---------------- | -------------- | ---------------------------------------------------------------------- |
| `history_id`     | Text           | Primary key.                                                           |
| `ticket_id`      | Text           | The ticket.                                                            |
| `actor_id`       | Text, nullable | Who made the change. Null for system changes.                          |
| `actor_role`     | Text           |                                                                        |
| `field`          | Text           | The changed field, or `created`, `comment` or `attachment`.            |
| `previous_value` | JSON, nullable |                                                                        |
| `next_value`     | JSON, nullable | The new value. For comments and attachments, the ID of the new record. |
| `created_at`     | Timestamp      |                                                                        |

## `quicktix_identity_links`

| Column         | Type      | Notes                                          |
| -------------- | --------- | ---------------------------------------------- |
| `anonymous_id` | Text      | Primary key. Belongs to one user, permanently. |
| `user_id`      | Text      | One user can have many anonymous IDs.          |
| `linked_at`    | Timestamp |                                                |

## Change data through QuickTix

You can read these tables from your own reports. Make changes through QuickTix, because direct writes skip history, hooks and duplicate grouping. In particular, a status changed by hand leaves `open_fingerprint` wrong.
