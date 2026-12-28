# Event reference

QuickTix uses the word "event" for two things: **hooks** that your server code subscribes to, and **log events** that make up a user's activity log.

## Server hooks

Use hooks to send emails, post to chat or start a workflow.

```ts
import { sendEmail } from "./your-email";
import { quickTixServer } from "./quicktix-server";

const unsubscribe = quickTixServer.quickTixOn(
  "ticketCommentAdded",
  async ({ ticket, comment }) => {
    const isForReporter =
      comment.visibility === "public" && comment.authorRole !== "user";
    if (!isForReporter || ticket.reporterUserId === null) return;
    await sendEmail(ticket.reporterUserId, `New reply: ${ticket.title}`);
  },
);

export { unsubscribe };
```

| Hook                    | Payload                      | Fires when                                                      |
| ----------------------- | ---------------------------- | --------------------------------------------------------------- |
| `ticketCreated`         | `{ ticket }`                 | A ticket is opened, by a user or an error.                      |
| `ticketRecurred`        | `{ ticket }`                 | A known error happens again and is added to its open ticket.    |
| `ticketUpdated`         | `{ ticket, changes }`        | Any field changes. `changes` holds one history entry per field. |
| `ticketStatusChanged`   | `{ ticket, previousStatus }` | The status changes. Fires after `ticketUpdated`.                |
| `ticketCommentAdded`    | `{ ticket, comment }`        | A comment or internal note is added.                            |
| `ticketAttachmentAdded` | `{ ticket, attachment }`     | An attachment is recorded.                                      |
| `identityLinked`        | `{ link }`                   | An anonymous ID is linked to a user.                            |

### How listeners run

- They run after the data is saved. A failing listener cannot undo the change.
- QuickTix waits for them before it answers the request, because serverless platforms stop work once a response is sent. Put slow work in a queue.
- A failure goes to `onInternalError`. Other listeners still run, and the caller is not told.
- Hooks fire only in the process that made the change.
- `ticket` is the full record, including fields users may not see. Check `comment.visibility` before you notify a user.

## Log event kinds

| Kind           | Recorded by                     | `name`                        | `data`                                       |
| -------------- | ------------------------------- | ----------------------------- | -------------------------------------------- |
| `custom`       | `quickTixLogEvent`              | Your event name               | Your data                                    |
| `error`        | Uncaught and reported errors    | The error's name              | `message`, `stack`                           |
| `network`      | Failed requests                 | Method and URL                | `status` or `reason`, `durationMilliseconds` |
| `navigation`   | Page changes                    | The new page                  | `from`, or `null` for the first page         |
| `interaction`  | Clicks, changes and submissions | `click`, `change` or `submit` | `element`, its attributes and `label`        |
| `console`      | `console.warn`, `console.error` | `warn` or `error`             | `message`                                    |
| `environment`  | Page load                       | `environment`                 | Browser and device details                   |
| `server_error` | `quickTixCaptureServerError`    | The error's name              | `message`, `stack`                           |

Every log event also has an `eventId`, `sessionId`, `userId`, `anonymousId` and `occurredAt`. See the [data schema](data-schema.md#quicktix_log_events).
