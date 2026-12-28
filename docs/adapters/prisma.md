# Prisma adapter

Works with Prisma on PostgreSQL and MySQL. Other Prisma databases are not supported.

## 1. Add the models

Copy everything in `node_modules/quicktix/schema/quicktix.prisma` into your `schema.prisma`, then create a migration:

```sh
npx prisma migrate dev --name add_quicktix
```

Keep the model names. The adapter finds its models on the client by name.

## 2. Create the adapter

```ts
import { createQuickTixPrismaAdapter } from "quicktix/adapters/prisma";

import { prisma } from "./your-prisma-client";

export const storage = createQuickTixPrismaAdapter({ client: prisma });
```

If TypeScript reports a missing property such as `quickTixTicket`, run `npx prisma generate`.

## Good to know

- **On MySQL, set the collation.** Create the database with `utf8mb4_bin`. The default ignores case, which would treat the user IDs `Alice` and `alice` as one person.
- **On MySQL, IDs are limited to 191 characters.** That is Prisma's default column length, and QuickTix refuses longer IDs.
- **Repeated errors use a retry.** Prisma cannot add to a JSON list in one step, so the adapter checks that nothing changed and tries again if it did. When very many identical errors arrive at once, some may not be counted.
- **Add indexes for large PostgreSQL tables.** The Prisma models have no index on `tags` or `affectedUserIds`. If you filter by tag often, copy the two `gin` indexes from `schema/postgres.sql` into a migration.
