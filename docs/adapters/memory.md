# Memory adapter

Keeps everything in the server's memory. Use it for tests, demos and local development.

```ts
import { createTixFixMemoryAdapter } from "tixfix/adapters/memory";
import { createTixFixServer } from "tixfix/server";

export const tixFixServer = createTixFixServer({
  storage: createTixFixMemoryAdapter(),
  resolveCaller: () => null,
});
```

## Limits

- All data is lost when the process stops.
- Data is not shared between processes, so it does not work on serverless platforms or with several servers.
- Memory use grows until you call `tixFixPurgeExpiredLogs`.

## In tests

Create a new adapter for each test, so no data carries over. Pass `clock` to `createTixFixServer` to control the time.
