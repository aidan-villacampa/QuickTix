import { vi } from "vitest";

import { createTixFixMemoryAdapter } from "../../src/adapters/memory";
import {
  createTixFixServer,
  type TixFixCaller,
  type TixFixServerConfig,
} from "../../src/server";
import type { TixFixLogEventInput } from "../../src/shared/tixFixTypes";

export const TEST_NOW = "2026-01-10T12:00:00.000Z";

export const ALICE: TixFixCaller = {
  userId: "alice",
  anonymousId: "anonymous-alice",
  role: "user",
};
export const BOB: TixFixCaller = {
  userId: "bob",
  anonymousId: null,
  role: "user",
};
export const VISITOR: TixFixCaller = {
  userId: null,
  anonymousId: "anonymous-alice",
  role: "user",
};
export const SUPPORT: TixFixCaller = {
  userId: "sam",
  anonymousId: null,
  role: "support",
};

export function buildEventInput(
  overrides: Partial<TixFixLogEventInput> = {},
): TixFixLogEventInput {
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

export function createTestServer(overrides: Partial<TixFixServerConfig> = {}) {
  const time = { now: new Date(TEST_NOW) };
  const storage = overrides.storage ?? createTixFixMemoryAdapter();
  const onInternalError = vi.fn<(error: unknown) => void>();
  const server = createTixFixServer({
    resolveCaller: () => null,
    onInternalError,
    clock: () => time.now,
    ...overrides,
    storage,
  });
  return { server, storage, onInternalError, time };
}
