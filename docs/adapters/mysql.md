# MySQL adapter

Works with MySQL 8 through the promise version of [`mysql2`](https://sidorares.github.io/node-mysql2/docs).

## 1. Create the tables

```sh
mysql --user=you --password your_database < node_modules/quicktix/schema/mysql.sql
```

The file is safe to run more than once.

## 2. Create the adapter

```ts
import { createPool } from "mysql2/promise";
import { createQuickTixMysqlAdapter } from "quicktix/adapters/mysql";

const pool = createPool({ uri: process.env.DATABASE_URL ?? "" });

export const storage = createQuickTixMysqlAdapter({ pool });
```

Import from `mysql2/promise`, not `mysql2`. The callback version does not work. Pass a pool, not a single connection, because the adapter uses a transaction for each change to a ticket.

## Good to know

- **Keep the collation.** The tables use `utf8mb4_bin`. MySQL's default collations ignore case, which would treat the user IDs `Alice` and `alice` as one person.
- **Timestamps are text.** They are stored as ISO 8601 UTC, such as `2026-01-31T09:30:00.000Z`. They sort correctly and ignore server time zones.
- **IDs are limited to 191 characters.** This applies to user, anonymous and event IDs.
- **Deadlocks are tried again.** MySQL can cancel one of two transactions that wait for each other. The adapter repeats it a limited number of times.
- **MariaDB is not supported.** Its JSON handling differs from MySQL's.
