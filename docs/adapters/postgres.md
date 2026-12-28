# PostgreSQL adapter

Works with PostgreSQL 13 and later through the [`pg`](https://node-postgres.com) driver.

## 1. Create the tables

```sh
psql "$DATABASE_URL" -f node_modules/quicktix/schema/postgres.sql
```

The file is safe to run more than once. You can also copy it into your migrations folder.

## 2. Create the adapter

```ts
import { Pool } from "pg";
import { createQuickTixPostgresAdapter } from "quicktix/adapters/postgres";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const storage = createQuickTixPostgresAdapter({ pool });
```

Pass `storage` to `createQuickTixServer`. Use your app's existing pool if it has one.

## Permissions

The database user needs `SELECT`, `INSERT`, `UPDATE` and `DELETE` on the `quicktix_` tables. It does not need to own them.

## Other drivers

The adapter needs only a `query(text, parameters)` method that resolves to `{ rows, rowCount }`. Drivers with the same shape work too.

## Use another schema

Table names are not qualified, so PostgreSQL finds them through `search_path`. To keep the tables in their own schema, set the path on the connection:

```ts
import { Pool } from "pg";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  options: "-c search_path=support",
});
```
