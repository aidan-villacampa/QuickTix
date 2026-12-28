# Storage adapters

A storage adapter connects TixFix to a database. Each one takes the connection your app already has, and TixFix never closes it.

| Adapter                            | Import                     | You pass in                   | Set up with                                  |
| ---------------------------------- | -------------------------- | ----------------------------- | -------------------------------------------- |
| [Memory](adapters/memory.md)       | `tixfix/adapters/memory`   | Nothing                       | Nothing                                      |
| [PostgreSQL](adapters/postgres.md) | `tixfix/adapters/postgres` | A `pg` pool                   | `schema/postgres.sql`                        |
| [MySQL](adapters/mysql.md)         | `tixfix/adapters/mysql`    | A `mysql2/promise` pool       | `schema/mysql.sql`                           |
| [Supabase](adapters/supabase.md)   | `tixfix/adapters/supabase` | A server-side Supabase client | `schema/postgres.sql`, `schema/supabase.sql` |
| [Prisma](adapters/prisma.md)       | `tixfix/adapters/prisma`   | A Prisma client               | `schema/tixfix.prisma`                       |
| [Drizzle](adapters/drizzle.md)     | `tixfix/adapters/drizzle`  | A Drizzle PostgreSQL database | Exported table definitions                   |
| [MongoDB](adapters/mongodb.md)     | `tixfix/adapters/mongodb`  | A `Db` handle                 | `tixFixCreateMongodbIndexes`                 |

## Choose one

- If you already use Prisma or Drizzle, use that adapter. Your migrations then stay in one place.
- With Supabase, use the PostgreSQL adapter if your server can hold a direct database connection. Use the Supabase adapter if it can only reach the REST API.
- For anything else, [write your own](writing-a-storage-adapter.md).

## Find the schema files

The files ship with the package, in `node_modules/tixfix/schema`. Copy the one you need into your migrations folder, so it runs with your other migrations.

## Shared behaviour

All adapters follow the same contract:

- Table and collection names start with `tixfix_`.
- A unique rule on the open fingerprint stops two identical errors from opening two tickets.
- Deleting a ticket deletes everything attached to it.
- User IDs are compared exactly, so `Alice` and `alice` are different people.
