# QuickTix

QuickTix is a headless ticket and support library for web applications, written in TypeScript.

It records what each user does, turns problems into tickets, and attaches the user's recent activity to every ticket so a developer can see what led up to it. Everything is stored in your own database. QuickTix ships no interface: you build the screens, and it supplies the tools behind them.

## What you get

- **Per-user activity logs:** custom events, errors, failed requests, page changes, clicks, console output and browser details. Each source can be switched off.
- **Tickets with a look-back trail:** opened by users, by browser errors or by server errors. The user's recent events are copied onto the ticket.
- **Duplicate grouping:** a repeated error adds to its open ticket instead of opening another.
- **Support workflow:** status, priority, severity, assignment, tags, comments, internal notes, attachments and full change history.
- **Access rules:** users see only their own tickets. Support and developer roles see all of them. You decide who has which role.
- **Privacy tools:** built-in redaction, your own redaction hook, log retention, and export and deletion of one user's data.
- **Your storage:** PostgreSQL, MySQL, Supabase, Prisma, Drizzle, MongoDB, or an adapter you write.
- **GitHub issues:** an optional sync that opens an issue for each ticket.

There are no runtime dependencies.

## What QuickTix connects to

Security scanners report that this package uses the network. These are all the requests it makes:

- **The browser client** sends activity and tickets to your own server, at the `endpoint` you set.
- **The GitHub sync** calls `api.github.com`, or the `apiUrl` you set. It does so only if you create the sync with your own token.

The storage adapters use the database connection you pass in. QuickTix sends nothing to its author, reads no environment variables or files, and runs no install scripts.

## Install

```sh
npm install quicktix
```

QuickTix needs Node.js 22 or later on the server.

## Set up the server

Apply [`schema/postgres.sql`](schema/postgres.sql) to your database, then create one server and mount it.

```ts
import { createServer } from "node:http";

import { Pool } from "pg";
import { createQuickTixPostgresAdapter } from "quicktix/adapters/postgres";
import {
  createQuickTixNodeHttpHandler,
  createQuickTixServer,
} from "quicktix/server";

import { findSessionUser } from "./your-auth";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const quickTixServer = createQuickTixServer({
  storage: createQuickTixPostgresAdapter({ pool }),
  resolveCaller: async (request) => {
    const user = await findSessionUser(request.headers.get("cookie"));
    if (!user) return null;
    return { userId: user.id, role: user.isStaff ? "support" : "user" };
  },
});

const handleQuickTixRequest = createQuickTixNodeHttpHandler(quickTixServer);

createServer((request, response) => {
  if (request.url?.startsWith("/api/quicktix/")) {
    void handleQuickTixRequest(request, response);
    return;
  }
  response.end("Your app");
}).listen(3000);
```

## Set up the browser

```ts
import { createQuickTixClient } from "quicktix/client";

export const quickTixClient = createQuickTixClient({
  endpoint: "/api/quicktix",
});

// After login
await quickTixClient.quickTixIdentifyUser("user_123");

// Anywhere in your app
quickTixClient.quickTixLogEvent("checkout_started", { cartSize: 3 });

// From your own support form
await quickTixClient.quickTixSubmitTicket({
  title: "I cannot pay",
  description: "The pay button does nothing.",
});

// On logout
await quickTixClient.quickTixResetIdentity();
```

Uncaught browser errors now open tickets without further code.

## Entry points

| Import                         | Runs in         | Contains                                    |
| ------------------------------ | --------------- | ------------------------------------------- |
| `quicktix/client`              | Browser         | `createQuickTixClient`                      |
| `quicktix/server`              | Server          | `createQuickTixServer`, the Node.js bridge  |
| `quicktix/adapters/*`          | Server          | One storage adapter per database            |
| `quicktix/integrations/github` | Server          | `createQuickTixGithubIssueSync`             |
| `quicktix`                     | Both            | Shared types, constants and `QuickTixError` |
| `quicktix/schema/*`            | Migration tools | SQL files and the Prisma models             |

Every method starts with `quickTix`, every type with `QuickTix`, every table with `quicktix_` and every header with `x-quicktix-`. QuickTix adds nothing to `window`.

## Documentation

- [Quick start](docs/quick-start.md)
- [Client SDK](docs/client-sdk.md)
- [Server core](docs/server-core.md)
- [HTTP API](docs/http-api.md)
- [Event reference](docs/event-reference.md)
- [Storage adapters](docs/storage-adapters.md)
- [Writing a storage adapter](docs/writing-a-storage-adapter.md)
- [Data schema](docs/data-schema.md)
- [Privacy and retention](docs/privacy-and-retention.md)
- [GitHub sync](docs/github-sync.md)
- [Upgrading](docs/upgrading.md)

Run `npm run docs:dev` in this repository to read them as a website.

## Example app

```sh
npm install
npm run example
```

Open <http://127.0.0.1:4180>. The example is a plain Node.js server and one HTML page in [`examples/basic-app`](examples/basic-app). It keeps its data in memory, and its login is not secure.

## Development

| Command                | What it does                                         |
| ---------------------- | ---------------------------------------------------- |
| `npm test`             | Runs the tests                                       |
| `npm run verify`       | Checks formatting, lint, types and tests, and builds |
| `npm run test:package` | Loads the built package as ESM and CommonJS          |
| `npm run docs:build`   | Builds the documentation site                        |

The PostgreSQL, Drizzle and Supabase statements are tested against an in-process PostgreSQL engine. MySQL, Prisma and MongoDB are tested against stand-ins, which cannot show how a real database behaves under load. The CI workflow has a job for live databases. To run those tests yourself, set `QUICKTIX_TEST_POSTGRES_URL`, `QUICKTIX_TEST_MYSQL_URL` or `QUICKTIX_TEST_MONGODB_URL`. Use empty throwaway databases, because the tests delete data.

## Releasing

1. Change the version with `npm version <version> --no-git-tag-version` and merge that into `main`.
2. On GitHub, publish a release from `main` with a new tag: `v` followed by the version, such as `v0.2.1`.

The [release workflow](.github/workflows/release.yml) then runs all tests, including those on live databases, and publishes to npm. It stops if the tag and the version differ.

npm accepts the workflow through [trusted publishing](https://docs.npmjs.com/trusted-publishers/), so no token is stored on GitHub.

## Author

Aidan Villacampa

## License

[MIT](LICENSE)
