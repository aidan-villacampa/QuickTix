import type { TixFixStorageAdapter } from "../adapters/TixFixStorageAdapter";
import {
  TIXFIX_DEFAULT_ENDPOINT,
  TIXFIX_DEFAULT_LOOKBACK_MAX_AGE_MINUTES,
  TIXFIX_DEFAULT_LOOKBACK_MAX_EVENTS,
  TIXFIX_DEFAULT_RETENTION_LOG_DAYS,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import type {
  TixFixInternalErrorListener,
  TixFixRedactHook,
} from "../shared/tixFixTypes";
import {
  createTixFixEventHooks,
  type TixFixEventHooks,
} from "./tixFixEventHooks";
import type { TixFixServerConfig } from "./tixFixServerTypes";
import { tixFixGuardStorage } from "./tixFixStorageGuard";

/** Resolved configuration shared by every server module. */
export interface TixFixServerContext {
  storage: TixFixStorageAdapter;
  hooks: TixFixEventHooks;
  resolveCaller: TixFixServerConfig["resolveCaller"];
  basePath: string;
  triggers: {
    userSubmitted: boolean;
    clientError: boolean;
    serverError: boolean;
  };
  lookback: { maxEvents: number; maxAgeMinutes: number };
  retentionLogDays: number | null;
  redact: TixFixRedactHook;
  reportInternalError: TixFixInternalErrorListener;
  clock: () => Date;
}

export function createTixFixServerContext(
  config: TixFixServerConfig,
): TixFixServerContext {
  const reportInternalError = config.onInternalError ?? logInternalError;
  return {
    storage: tixFixGuardStorage(config.storage),
    hooks: createTixFixEventHooks(reportInternalError),
    resolveCaller: config.resolveCaller,
    basePath: resolveBasePath(config.basePath),
    triggers: {
      userSubmitted: true,
      clientError: true,
      serverError: true,
      ...config.triggers,
    },
    lookback: resolveLookback(config.lookback),
    retentionLogDays: resolveRetention(config.retention),
    redact: config.redact ?? ((event) => event),
    reportInternalError,
    clock: config.clock ?? (() => new Date()),
  };
}

function logInternalError(error: unknown): void {
  console.error("[TixFix]", error);
}

function resolveBasePath(basePath = TIXFIX_DEFAULT_ENDPOINT): string {
  if (!basePath.startsWith("/")) {
    throw new TixFixError(
      "invalid_configuration",
      "basePath must start with a slash",
    );
  }
  return basePath.replace(/\/+$/, "");
}

function resolveLookback(
  lookback: TixFixServerConfig["lookback"],
): TixFixServerContext["lookback"] {
  const maxEvents = lookback?.maxEvents ?? TIXFIX_DEFAULT_LOOKBACK_MAX_EVENTS;
  const maxAgeMinutes =
    lookback?.maxAgeMinutes ?? TIXFIX_DEFAULT_LOOKBACK_MAX_AGE_MINUTES;
  if (!Number.isInteger(maxEvents) || maxEvents < 0) {
    throw new TixFixError(
      "invalid_configuration",
      "lookback.maxEvents must be a whole number of zero or more",
    );
  }
  assertPositive(maxAgeMinutes, "lookback.maxAgeMinutes");
  return { maxEvents, maxAgeMinutes };
}

function resolveRetention(
  retention: TixFixServerConfig["retention"],
): number | null {
  if (retention?.logDays === null) return null;
  const logDays = retention?.logDays ?? TIXFIX_DEFAULT_RETENTION_LOG_DAYS;
  assertPositive(logDays, "retention.logDays");
  return logDays;
}

function assertPositive(value: number, field: string): void {
  if (Number.isFinite(value) && value > 0) return;
  throw new TixFixError(
    "invalid_configuration",
    `${field} must be greater than zero`,
  );
}
