import { vi } from "vitest";

import { createQuickTixMemoryAdapter } from "../../src/adapters/memory";
import {
  createQuickTixServer,
  type QuickTixCaller,
  type QuickTixServerConfig,
} from "../../src/server";
import type { QuickTixLogEventInput } from "../../src/shared/quickTixTypes";

export const TEST_NOW = "2026-01-10T12:00:00.000Z";

export const ALICE: QuickTixCaller = {
  userId: "alice",
  anonymousId: "anonymous-alice",
  role: "user",
};
export const BOB: QuickTixCaller = {
  userId: "bob",
  anonymousId: null,
  role: "user",
};
export const VISITOR: QuickTixCaller = {
  userId: null,
  anonymousId: "anonymous-alice",
  role: "user",
};
export const SUPPORT: QuickTixCaller = {
  userId: "sam",
  anonymousId: null,
  role: "support",
};

export function buildEventInput(
  overrides: Partial<QuickTixLogEventInput> = {},
): QuickTixLogEventInput {
  return {
    eventId: globalThis.crypto.randomUUID(),
    sessionId: null,
    kind: "custom",
    name: "clicked",
    data: {},
    occurredAt: TEST_NOW,
    ...overrides,
  };
}

export function createTestServer(
  overrides: Partial<QuickTixServerConfig> = {},
) {
  const time = { now: new Date(TEST_NOW) };
  const storage = overrides.storage ?? createQuickTixMemoryAdapter();
  const onInternalError = vi.fn<(error: unknown) => void>();
  const server = createQuickTixServer({
    resolveCaller: () => null,
    onInternalError,
    clock: () => time.now,
    ...overrides,
    storage,
  });
  return { server, storage, onInternalError, time };
}
