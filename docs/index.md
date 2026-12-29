# QuickTix

QuickTix is a headless ticket and support library for web applications. It records what each user does, turns problems into tickets, and stores everything in your own database. You build the interface.

## How it fits together

1. The **client SDK** runs in the browser. It records activity and sends it to your server in batches.
2. The **server core** runs in your backend. It works out who is calling, applies access rules and redaction, and manages tickets.
3. A **storage adapter** writes everything to the database you already use.
4. **Event hooks** tell your code when something happens to a ticket.

When a ticket is created, the user's recent events are copied onto it. This copy is the ticket's _trail_, and it stays with the ticket after the original logs expire.

## Where to start

- [Quick start](quick-start.md): a working setup from nothing.
- [Client SDK](client-sdk.md): everything the browser side can do.
- [Server core](server-core.md): configuration, roles, tickets and grouping.
- [HTTP API](http-api.md): the routes, for clients in other languages.
- [Event reference](event-reference.md): every hook and logged event.
- [Storage adapters](storage-adapters.md): set up your database.
- [Writing a storage adapter](writing-a-storage-adapter.md): support another database.
- [Data schema](data-schema.md): every table and field.
- [Privacy and retention](privacy-and-retention.md): what is stored, for how long, and how to remove it.
- [GitHub sync](github-sync.md): open an issue for each ticket.
- [Upgrading](upgrading.md): what to do when you move from 0.1.0.

## What is left to you

- All screens, including the support form and the ticket list.
- Login and roles. QuickTix asks your code who the caller is.
- Uploading files. QuickTix stores an attachment's name, type, size and URL.
- Rate limiting and CORS. QuickTix calls your limiter through `admitRequest`.
- Running the log purge on a schedule.

QuickTix is written by Aidan Villacampa and released under the MIT license.
