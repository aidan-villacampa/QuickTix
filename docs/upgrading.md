# Upgrading from 0.1.0

No tables or columns change, so there is no data to migrate. Work through the parts that apply to you.

## Every app

- **Pages that are already open keep working.** Older browser code can talk to the new server.
- **Tickets need an owner.** `POST /tickets` without a login and without the anonymous ID header now gives `400`. Before, it stored a ticket that its author could never read. The client SDK always sends the header.
- **Linked anonymous IDs no longer give access.** After a visitor has logged in once, their earlier tickets can be read only while they are logged in. If you show tickets to logged-out visitors, expect these to disappear from their list.
- **More text is redacted.** Changed titles, categories, tags and attachment names now pass the built-in redaction. Text that is already stored does not change.
- **Two people can no longer overwrite each other's status change.** The second one now gets `invalid_input` if the change is no longer allowed.

## Supabase

Run `node_modules/quicktix/schema/supabase.sql` again **before** you deploy the new version. It adds three functions that the adapter now needs. The version you are running does not use them, so there is no downtime.

If you deploy first, changing tickets and adding comments or attachments fails with `storage_failure` until you run it.

## MySQL

Pass a pool to `createQuickTixMysqlAdapter`. A single connection is refused with `invalid_configuration`.

## Prisma

The client needs interactive transactions, which `$transaction` offers when it receives a function. They are part of Prisma 4.7 and later.

## MongoDB

Tickets get a `pendingRecords` field when they next change. See [good to know](adapters/mongodb.md#good-to-know) if you read the collections yourself.

Do not run the old and the new version together for long. The old one does not look in `pendingRecords`. If you go back to it, a record that was not moved yet stays hidden until you upgrade again.

## Your own adapter

The storage contract changed, and TypeScript shows where:

| Method                           | Change                                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `quickTixUpdateTicket`           | Receives one object with `ticketId`, `expected`, `changes` and `historyEntries`. Can also return `stale`. |
| `quickTixInsertTicketComment`    | Also receives a history entry. Returns `written`, `duplicate` or `missing`.                               |
| `quickTixInsertTicketAttachment` | Also receives a history entry. Returns `written`, `duplicate` or `missing`.                               |
| `quickTixGetIdentityLink`        | New. Returns who an anonymous ID is linked to.                                                            |

[Writing a storage adapter](writing-a-storage-adapter.md) explains what each must do. Copy the conformance suite again to test it.

## New options

- Server: [`redactText`](privacy-and-retention.md#add-your-own-redaction) and [`admitRequest`](server-core.md#limit-how-many-requests-arrive).
- Comments and attachments: [`commentId` and `attachmentId`](client-sdk.md#send-a-comment-or-attachment-again).
