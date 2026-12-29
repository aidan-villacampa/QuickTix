# Drizzle adapter

Works with Drizzle ORM 0.36 and later on PostgreSQL, with any PostgreSQL driver that Drizzle supports. Drizzle on MySQL and SQLite is not supported.

## 1. Add the tables

Export the QuickTix tables from your Drizzle schema file:

```ts
export {
  quickTixIdentityLinksTable,
  quickTixLogEventsTable,
  quickTixTicketAttachmentsTable,
  quickTixTicketCommentsTable,
  quickTixTicketHistoryTable,
  quickTixTicketsTable,
  quickTixTicketTrailEventsTable,
} from "quicktix/adapters/drizzle";
```

Then create and run a migration:

```sh
npx drizzle-kit generate
npx drizzle-kit migrate
```

## 2. Create the adapter

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { createQuickTixDrizzleAdapter } from "quicktix/adapters/drizzle";

const database = drizzle(process.env.DATABASE_URL ?? "");

export const storage = createQuickTixDrizzleAdapter({ database });
```

## Query the tables yourself

The exported tables are ordinary Drizzle tables, so you can use them in reports:

```ts
import { count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { quickTixTicketsTable } from "quicktix/adapters/drizzle";

const database = drizzle(process.env.DATABASE_URL ?? "");

export const ticketsByStatus = await database
  .select({ status: quickTixTicketsTable.status, total: count() })
  .from(quickTixTicketsTable)
  .groupBy(quickTixTicketsTable.status);
```

Read from the tables freely, but change tickets through QuickTix. Direct writes skip history, hooks and duplicate grouping.

## Good to know

The adapter changes tickets with a single SQL statement through Drizzle's `execute`, so it works with drivers that have no transactions, such as Neon over HTTP.
