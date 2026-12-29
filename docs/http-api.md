# HTTP API

The client SDK uses these routes. You can also call them from a mobile app or another language. Paths are relative to `basePath`, which is `/api/quicktix` by default.

## Requests

- Send your app's usual session cookie or token. QuickTix passes the request to `resolveCaller`.
- Send `content-type: application/json` with every `POST` and `PATCH`. Other types are refused, which also blocks cross-site form posts.
- Send `x-quicktix-anonymous-id` for logged-out visitors. Use a long random value, such as a UUID, and keep it private: whoever knows it can read that visitor's tickets.
- Bodies can be up to 1 MB.
- A `POST` to `/log-events`, `/error-reports` or `/tickets` can carry `expectedUserId`. If the logged-in user is someone else, the answer is `409`. Send it when you keep activity to send later, so that it never ends up under the next user. It does not log anyone in.

| Method  | Path                             | Body                                | Success                         |
| ------- | -------------------------------- | ----------------------------------- | ------------------------------- |
| `POST`  | `/log-events`                    | `{ events, sentAt? }`               | `202` `{ accepted }`            |
| `POST`  | `/error-reports`                 | `{ error, environment? }`           | `202` `{ ticketId, grouped }`   |
| `POST`  | `/identity`                      | `{ userId? }`                       | `200` The identity link         |
| `GET`   | `/tickets`                       | None                                | `200` `{ tickets, nextCursor }` |
| `POST`  | `/tickets`                       | Ticket input                        | `201` The ticket                |
| `GET`   | `/tickets/:ticketId`             | None                                | `200` Ticket details            |
| `PATCH` | `/tickets/:ticketId`             | Ticket changes                      | `200` The ticket                |
| `POST`  | `/tickets/:ticketId/comments`    | `{ body, visibility?, commentId? }` | `201` The comment               |
| `POST`  | `/tickets/:ticketId/attachments` | Attachment input                    | `201` The attachment            |

## Log events

```json
{
  "sentAt": "2026-01-10T12:00:05.000Z",
  "events": [
    {
      "eventId": "0b9f6c1e-4b53-4a57-9f0c-1f2f5f0f7a11",
      "sessionId": null,
      "kind": "custom",
      "name": "checkout_started",
      "data": { "cartSize": 3 },
      "occurredAt": "2026-01-10T12:00:00.000Z"
    }
  ]
}
```

A request holds up to 200 events. Give each a unique `eventId`: an ID that is already stored is ignored, so retries are safe. `sentAt` is the sender's clock, which QuickTix uses to correct devices set to the wrong time.

## Error reports

```json
{
  "error": {
    "name": "TypeError",
    "message": "cart is undefined",
    "stack": null
  },
  "environment": { "appVersion": "4.2.0" }
}
```

Send log events first, so that they are in the trail when the ticket is created.

## Ticket filters

`GET /tickets` accepts `status`, `assigneeId`, `tag`, `reporterUserId`, `pageSize` and `cursor` as query parameters. Repeat `status` to match several:

```text
/api/quicktix/tickets?status=open&status=reopened&pageSize=50
```

## Ticket input

| Field         | Required | Limit                             |
| ------------- | -------- | --------------------------------- |
| `title`       | Yes      | 300 characters                    |
| `description` | Yes      | 20,000 characters                 |
| `priority`    | No       | `low`, `normal`, `high`, `urgent` |
| `severity`    | No       | `minor`, `major`, `critical`      |
| `category`    | No       | 200 characters                    |
| `tags`        | No       | 50 tags of 100 characters         |
| `environment` | No       | A JSON object                     |

A ticket needs an owner, so a request without a login needs the anonymous ID header.

## Attachment input

| Field          | Required | Limit                                             |
| -------------- | -------- | ------------------------------------------------- |
| `fileName`     | Yes      | 200 characters                                    |
| `contentType`  | Yes      | 200 characters                                    |
| `sizeBytes`    | Yes      | A whole number                                    |
| `url`          | Yes      | Starts with `http://`, `https://` or a single `/` |
| `attachmentId` | No       | 191 characters                                    |

`commentId` and `attachmentId` make a retry safe. The same ID with the same content is stored once and returned again. With other content it gives `409`.

## Errors

Every failure has the same shape:

```json
{ "error": { "code": "not_found", "message": "Ticket not found" } }
```

| Status | Codes                                                       |
| ------ | ----------------------------------------------------------- |
| `400`  | `invalid_input`                                             |
| `403`  | `forbidden`                                                 |
| `404`  | `not_found`                                                 |
| `405`  | `method_not_allowed`                                        |
| `409`  | `conflict`                                                  |
| `413`  | `payload_too_large`                                         |
| `415`  | `unsupported_media_type`                                    |
| `429`  | `rate_limited`                                              |
| `500`  | `storage_failure`, `internal_error` and other server faults |
