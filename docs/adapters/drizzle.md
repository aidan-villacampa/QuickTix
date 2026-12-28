# Drizzle adapter

Works with Drizzle ORM 0.36 and later on PostgreSQL, with any PostgreSQL driver that Drizzle supports. Drizzle on MySQL and SQLite is not supported.

## 1. Add the tables

Export the TixFix tables from your Drizzle schema file:

```ts
export {
  tixFixIdentityLinksTable,
  tixFixLogEventsTable,
  tixFixTicketAttachmentsTable,
  tixFixTicketCommentsTable,
  tixFixTicketHistoryTable,
  tixFixTicketsTable,
  tixFixTicketTrailEventsTable,
} from "tixfix/adapters/drizzle";
```

Then create and run a migration:

```sh
npx drizzle-kit generate
npx drizzle-kit migrate
```

## 2. Create the adapter

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { createTixFixDrizzleAdapter } from "tixfix/adapters/drizzle";

const database = drizzle(process.env.DATABASE_URL ?? "");

export const storage = createTixFixDrizzleAdapter({ database });
```

## Query the tables yourself

The exported tables are ordinary Drizzle tables, so you can use them in reports:

```ts
import { count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { tixFixTicketsTable } from "tixfix/adapters/drizzle";

const database = drizzle(process.env.DATABASE_URL ?? "");

export const ticketsByStatus = await database
  .select({ status: tixFixTicketsTable.status, total: count() })
  .from(tixFixTicketsTable)
  .groupBy(tixFixTicketsTable.status);
```

Read from the tables freely, but change tickets through TixFix. Direct writes skip history, hooks and duplicate grouping.
