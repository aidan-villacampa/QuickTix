# Memory adapter

Keeps everything in the server's memory. Use it for tests, demos and local development.

```ts
import { createQuickTixMemoryAdapter } from "quicktix/adapters/memory";
import { createQuickTixServer } from "quicktix/server";

export const quickTixServer = createQuickTixServer({
  storage: createQuickTixMemoryAdapter(),
  resolveCaller: () => null,
});
```

## Limits

- All data is lost when the process stops.
- Data is not shared between processes, so it does not work on serverless platforms or with several servers.
- Memory use grows until you call `quickTixPurgeExpiredLogs`.

## In tests

Create a new adapter for each test, so no data carries over. Pass `clock` to `createQuickTixServer` to control the time.
