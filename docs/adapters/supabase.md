# Supabase adapter

Works through Supabase's REST API with `@supabase/supabase-js` version 2 or later. If your server can connect to the database directly, the [PostgreSQL adapter](postgres.md) needs fewer requests.

## 1. Create the tables

Run these two files in order, in the SQL editor or as migrations:

1. `node_modules/quicktix/schema/postgres.sql` creates the tables.
2. `node_modules/quicktix/schema/supabase.sql` locks them down and adds four functions.

Run both. Without the second file, the tables may be reachable with your public key.

When you upgrade QuickTix, run the second file again before you deploy the new version. Both files are safe to run more than once.

## 2. Create the adapter

```ts
import { createClient } from "@supabase/supabase-js";
import { createQuickTixSupabaseAdapter } from "quicktix/adapters/supabase";

const client = createClient(
  process.env.SUPABASE_URL ?? "",
  process.env.SUPABASE_SECRET_KEY ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

export const storage = createQuickTixSupabaseAdapter({ client });
```

::: danger Keep this client on the server
It uses the secret (`service_role`) key, which bypasses row level security. Never put that key in browser code or in a variable that your framework exposes to the browser.
:::

## 3. Identify callers with Supabase Auth

```ts
import { createClient } from "@supabase/supabase-js";
import type { QuickTixServerConfig } from "quicktix/server";

const authClient = createClient(
  process.env.SUPABASE_URL ?? "",
  process.env.SUPABASE_PUBLISHABLE_KEY ?? "",
);

export const resolveCaller: QuickTixServerConfig["resolveCaller"] = async (
  request,
) => {
  const token = request.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return null;
  const { data } = await authClient.auth.getUser(token);
  if (!data.user) return null;
  const isStaff = data.user.app_metadata["role"] === "support";
  return { userId: data.user.id, role: isStaff ? "support" : "user" };
};
```

Read roles from `app_metadata`. Users can edit their own `user_metadata`.

On the client, send the token with [`getHeaders`](../client-sdk.md#send-an-authorization-token).

## How access works

Row level security is on with no policies, and the `anon` and `authenticated` roles have no privileges. Only your server can reach the tables, and QuickTix applies the access rules there.

The REST API sends one statement per request, so writes that must happen as one step use functions. Only `service_role` may run them.

| Function                            | Does as one step                                    |
| ----------------------------------- | --------------------------------------------------- |
| `quicktix_update_ticket`            | Checks and changes a ticket, and adds its history.  |
| `quicktix_insert_ticket_comment`    | Adds a comment and its history entry.               |
| `quicktix_insert_ticket_attachment` | Adds an attachment and its history entry.           |
| `quicktix_record_ticket_occurrence` | Counts a repeated error and adds the affected user. |
