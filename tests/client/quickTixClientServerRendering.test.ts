import { expect, it, vi } from "vitest";

import { createQuickTixClient } from "../../src/client";

it("does nothing when created outside a browser", async () => {
  const originalFetch = globalThis.fetch;
  const transport = vi.fn();
  const onInternalError = vi.fn();
  const client = createQuickTixClient({ transport, onInternalError });
  client.quickTixLogEvent("rendered on the server");
  await client.quickTixFlush();
  await client.quickTixShutdown();
  expect(transport).not.toHaveBeenCalled();
  expect(onInternalError).not.toHaveBeenCalled();
  expect(globalThis.fetch).toBe(originalFetch);
});
