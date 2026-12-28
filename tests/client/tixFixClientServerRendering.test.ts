import { expect, it, vi } from "vitest";

import { createTixFixClient } from "../../src/client";

it("does nothing when created outside a browser", async () => {
  const originalFetch = globalThis.fetch;
  const transport = vi.fn();
  const onInternalError = vi.fn();
  const client = createTixFixClient({ transport, onInternalError });
  client.tixFixLogEvent("rendered on the server");
  await client.tixFixFlush();
  await client.tixFixShutdown();
  expect(transport).not.toHaveBeenCalled();
  expect(onInternalError).not.toHaveBeenCalled();
  expect(globalThis.fetch).toBe(originalFetch);
});
