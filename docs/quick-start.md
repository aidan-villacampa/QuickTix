# Quick start

This guide sets up QuickTix with in-memory storage, so you can try it before you touch a database.

## 1. Install

```sh
npm install quicktix
```

The server side needs Node.js 22 or later.

## 2. Create the server

Create one QuickTix server and reuse it for every request.

```ts
import { createQuickTixMemoryAdapter } from "quicktix/adapters/memory";
import { createQuickTixServer } from "quicktix/server";

import { findSessionUser } from "./your-auth";

export const quickTixServer = createQuickTixServer({
  storage: createQuickTixMemoryAdapter(),
  resolveCaller: async (request) => {
    const user = await findSessionUser(request.headers.get("cookie"));
    if (!user) return null;
    return { userId: user.id, role: user.isStaff ? "support" : "user" };
  },
});
```

`resolveCaller` is the most important option. It tells QuickTix who is making a request, using your own session or token. Return `null` for logged-out visitors. QuickTix never trusts a user ID or role sent by the browser.

## 3. Mount the handler

QuickTix answers requests below `/api/quicktix`. Choose the option that suits your framework.

### Frameworks that use web `Request` and `Response`

Pass the request straight through. This is a catch-all route in Next.js, saved as `app/api/quicktix/[...path]/route.ts`:

```ts
import { quickTixServer } from "./quicktix-server";

export const GET = quickTixServer.quickTixHandleRequest;
export const POST = quickTixServer.quickTixHandleRequest;
export const PATCH = quickTixServer.quickTixHandleRequest;
```

### Node.js `http` and Express

```ts
import { createQuickTixNodeHttpHandler } from "quicktix/server";

import { app } from "./your-express-app";
import { quickTixServer } from "./quicktix-server";

app.use("/api/quicktix", createQuickTixNodeHttpHandler(quickTixServer));
```

Mount it before `express.json()` if you can. A body parser that runs first applies its own, smaller size limit.

### A different path

Set the same path on both sides: `basePath` on the server and `endpoint` on the client.

## 4. Create the client

Create one client when your page loads.

```ts
import { createQuickTixClient } from "quicktix/client";

export const quickTixClient = createQuickTixClient();
```

It starts recording at once. Outside a browser it does nothing, so it is safe to import during server rendering.

## 5. Connect login and logout

```ts
import { quickTixClient } from "./quicktix-client";

export async function afterLogin(userId: string) {
  await quickTixClient.quickTixIdentifyUser(userId);
}

export async function beforeLogout() {
  await quickTixClient.quickTixResetIdentity();
}
```

`quickTixIdentifyUser` links what the visitor did before logging in to their account. Always call `quickTixResetIdentity` on logout, or the next person to use the browser shares the same anonymous ID.

## 6. Let users ask for help

```ts
import { QuickTixError } from "quicktix";

import { quickTixClient } from "./quicktix-client";

export async function submitSupportForm(title: string, description: string) {
  try {
    return await quickTixClient.quickTixSubmitTicket({ title, description });
  } catch (error) {
    if (error instanceof QuickTixError && error.code === "invalid_input") {
      return null; // Show the message next to your form.
    }
    throw error;
  }
}
```

## 7. Report server errors

Call this where your app handles unexpected errors. It never rejects.

```ts
import { quickTixServer } from "./quicktix-server";

export async function onRequestError(error: unknown, userId: string | null) {
  await quickTixServer.quickTixCaptureServerError(error, {
    userId,
    environment: { release: "2026.1.0" },
  });
}
```

## 8. Read the tickets

A caller whose role is `support` or `developer` gets every ticket, with its trail.

```ts
import { quickTixClient } from "./quicktix-client";

const { tickets, nextCursor } = await quickTixClient.quickTixListTickets({
  statuses: ["open", "reopened"],
});

const [newest] = tickets;
if (newest) {
  const { trail, history } = await quickTixClient.quickTixGetTicket(
    newest.ticketId,
  );
  console.log(trail, history, nextCursor);
}
```

## Before production

- Replace the memory adapter with [one for your database](storage-adapters.md). Memory storage loses everything on restart.
- Schedule [`quickTixPurgeExpiredLogs`](privacy-and-retention.md#delete-old-logs).
- Add rate limiting in front of `/api/quicktix`. Logged-out visitors can post to it.
- Read [Privacy and retention](privacy-and-retention.md) and tell your users what you record.
