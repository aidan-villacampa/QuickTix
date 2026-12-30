# QuickTix

**Support tickets that show what the user did before the bug, stored in your own database.**

"The pay button doesn't work" isn't much to go on. QuickTix is a TypeScript library that attaches the user's recent activity to every ticket, so you can see what led up to it:

```text
14:01:19  navigation   /checkout
14:01:42  interaction  click "Apply"
14:01:42  network      POST /api/discounts  404
14:02:00  interaction  click "Pay now"
14:02:00  error        TypeError: Cannot read properties of undefined
```

Users can open tickets themselves, and uncaught browser errors open them automatically. If the same error happens again, it's added to the open ticket instead of creating another.

## Why QuickTix

- **Your data stays with you.** Tickets and activity go to your own database, with no QuickTix account or hosted service.
- **It fits your app.** There's no built-in interface. You build the screens, and QuickTix handles the tickets, access rules and history behind them.
- **It's careful with privacy.** It never records what people type into fields, hides common secrets such as passwords and tokens, and lets you switch off anything you don't want captured.
- **It's light.** There are no runtime dependencies.

Works with PostgreSQL, MySQL, Supabase, Prisma, Drizzle and MongoDB, or an adapter you write.

## Is it right for you?

**A good fit** if you have a web app with a Node.js 22+ server and want support tickets inside your own product.

**Not a good fit** if you want a ready-made help desk, live chat or session video replay.

**QuickTix is new**, and its API may still change before 1.0. PostgreSQL, MySQL and MongoDB are tested against live databases. Supabase and Drizzle are tested against an in-process PostgreSQL engine, and Prisma against a stand-in.

## What QuickTix connects to

Security scanners report that this package uses the network. These are all the requests it makes:

- **The browser client** sends activity and tickets to your own server, at the `endpoint` you set.
- **The GitHub sync** calls `api.github.com`, or the `apiUrl` you set. It does so only if you create the sync with your own token.

The storage adapters use the database connection you pass in. QuickTix sends nothing to its author, reads no environment variables or files, and runs no install scripts.

## What you get

- **Activity logs:** custom events, errors, failed requests, page changes, clicks, console output and browser details.
- **Support workflow:** status, priority, severity, assignment, tags, comments, internal notes, attachments and full change history.
- **Access rules:** users see only their own tickets, while support and developer roles see them all. You decide who has which role.
- **Privacy tools:** redaction, log retention, and export or deletion of one user's data.
- **GitHub issues:** an optional sync that opens an issue for each new ticket.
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
