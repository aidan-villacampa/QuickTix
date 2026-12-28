# Quick start

This guide sets up TixFix with in-memory storage, so you can try it before you touch a database.

## 1. Install

```sh
npm install tixfix
```

The server side needs Node.js 22 or later.

## 2. Create the server

Create one TixFix server and reuse it for every request.

```ts
import { createTixFixMemoryAdapter } from "tixfix/adapters/memory";
import { createTixFixServer } from "tixfix/server";

import { findSessionUser } from "./your-auth";

export const tixFixServer = createTixFixServer({
  storage: createTixFixMemoryAdapter(),
  resolveCaller: async (request) => {
    const user = await findSessionUser(request.headers.get("cookie"));
    if (!user) return null;
    return { userId: user.id, role: user.isStaff ? "support" : "user" };
  },
});
```

`resolveCaller` is the most important option. It tells TixFix who is making a request, using your own session or token. Return `null` for logged-out visitors. TixFix never trusts a user ID or role sent by the browser.

## 3. Mount the handler

TixFix answers requests below `/api/tixfix`. Choose the option that suits your framework.

### Frameworks that use web `Request` and `Response`

Pass the request straight through. This is a catch-all route in Next.js, saved as `app/api/tixfix/[...path]/route.ts`:

```ts
import { tixFixServer } from "./tixfix-server";

export const GET = tixFixServer.tixFixHandleRequest;
export const POST = tixFixServer.tixFixHandleRequest;
export const PATCH = tixFixServer.tixFixHandleRequest;
```

### Node.js `http` and Express

```ts
import { createTixFixNodeHttpHandler } from "tixfix/server";

import { app } from "./your-express-app";
import { tixFixServer } from "./tixfix-server";

app.use("/api/tixfix", createTixFixNodeHttpHandler(tixFixServer));
```

Mount it before `express.json()` if you can. A body parser that runs first applies its own, smaller size limit.

### A different path

Set the same path on both sides: `basePath` on the server and `endpoint` on the client.

## 4. Create the client

Create one client when your page loads.

```ts
import { createTixFixClient } from "tixfix/client";

export const tixFixClient = createTixFixClient();
```

It starts recording at once. Outside a browser it does nothing, so it is safe to import during server rendering.

## 5. Connect login and logout

```ts
import { tixFixClient } from "./tixfix-client";

export async function afterLogin(userId: string) {
  await tixFixClient.tixFixIdentifyUser(userId);
}

export async function beforeLogout() {
  await tixFixClient.tixFixResetIdentity();
}
```

`tixFixIdentifyUser` links what the visitor did before logging in to their account. Always call `tixFixResetIdentity` on logout, or the next person to use the browser shares the same anonymous ID.

## 6. Let users ask for help

```ts
import { TixFixError } from "tixfix";

import { tixFixClient } from "./tixfix-client";

export async function submitSupportForm(title: string, description: string) {
  try {
    return await tixFixClient.tixFixSubmitTicket({ title, description });
  } catch (error) {
    if (error instanceof TixFixError && error.code === "invalid_input") {
      return null; // Show the message next to your form.
    }
    throw error;
  }
}
```

## 7. Report server errors

Call this where your app handles unexpected errors. It never rejects.

```ts
import { tixFixServer } from "./tixfix-server";

export async function onRequestError(error: unknown, userId: string | null) {
  await tixFixServer.tixFixCaptureServerError(error, {
    userId,
    environment: { release: "2026.1.0" },
  });
}
```

## 8. Read the tickets

A caller whose role is `support` or `developer` gets every ticket, with its trail.

```ts
import { tixFixClient } from "./tixfix-client";

const { tickets, nextCursor } = await tixFixClient.tixFixListTickets({
  statuses: ["open", "reopened"],
});

const [newest] = tickets;
if (newest) {
  const { trail, history } = await tixFixClient.tixFixGetTicket(
    newest.ticketId,
  );
  console.log(trail, history, nextCursor);
}
```

## Before production

- Replace the memory adapter with [one for your database](storage-adapters.md). Memory storage loses everything on restart.
- Schedule [`tixFixPurgeExpiredLogs`](privacy-and-retention.md#delete-old-logs).
- Add rate limiting in front of `/api/tixfix`. Logged-out visitors can post to it.
- Read [Privacy and retention](privacy-and-retention.md) and tell your users what you record.
