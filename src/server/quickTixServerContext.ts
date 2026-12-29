import type { QuickTixStorageAdapter } from "../adapters/QuickTixStorageAdapter";
import {
  QUICKTIX_DEFAULT_ENDPOINT,
  QUICKTIX_DEFAULT_LOOKBACK_MAX_AGE_MINUTES,
  QUICKTIX_DEFAULT_LOOKBACK_MAX_EVENTS,
  QUICKTIX_DEFAULT_RETENTION_LOG_DAYS,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import { quickTixRedactText } from "../shared/quickTixRedaction";
import type {
  QuickTixInternalErrorListener,
  QuickTixRedactHook,
  QuickTixTextRedactor,
} from "../shared/quickTixTypes";
import {
  createQuickTixEventHooks,
  type QuickTixEventHooks,
} from "./quickTixEventHooks";
import type { QuickTixServerConfig } from "./quickTixServerTypes";
import { quickTixGuardStorage } from "./quickTixStorageGuard";

/** Resolved configuration shared by every server module. */
export interface QuickTixServerContext {
  storage: QuickTixStorageAdapter;
  hooks: QuickTixEventHooks;
  resolveCaller: QuickTixServerConfig["resolveCaller"];
  admitRequest: NonNullable<QuickTixServerConfig["admitRequest"]>;
  basePath: string;
  triggers: {
    userSubmitted: boolean;
    clientError: boolean;
    serverError: boolean;
  };
  lookback: { maxEvents: number; maxAgeMinutes: number };
  retentionLogDays: number | null;
  redact: QuickTixRedactHook;
  /** The built-in redaction, followed by the host's own. */
  redactText: QuickTixTextRedactor;
  reportInternalError: QuickTixInternalErrorListener;
  clock: () => Date;
}

export function createQuickTixServerContext(
  config: QuickTixServerConfig,
): QuickTixServerContext {
  const reportInternalError = config.onInternalError ?? logInternalError;
  return {
    storage: quickTixGuardStorage(config.storage),
    hooks: createQuickTixEventHooks(reportInternalError),
    resolveCaller: config.resolveCaller,
    admitRequest: config.admitRequest ?? (() => true),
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
    redactText: composeTextRedaction(config.redactText),
    reportInternalError,
    clock: config.clock ?? (() => new Date()),
  };
}

function composeTextRedaction(
  redactFurther: QuickTixServerConfig["redactText"],
): QuickTixTextRedactor {
  if (!redactFurther) return quickTixRedactText;
  return (text) => redactFurther(quickTixRedactText(text));
}

function logInternalError(error: unknown): void {
  console.error("[QuickTix]", error);
}

function resolveBasePath(basePath = QUICKTIX_DEFAULT_ENDPOINT): string {
  if (!basePath.startsWith("/")) {
    throw new QuickTixError(
      "invalid_configuration",
      "basePath must start with a slash",
    );
  }
  return basePath.replace(/\/+$/, "");
}

function resolveLookback(
  lookback: QuickTixServerConfig["lookback"],
): QuickTixServerContext["lookback"] {
  const maxEvents = lookback?.maxEvents ?? QUICKTIX_DEFAULT_LOOKBACK_MAX_EVENTS;
  const maxAgeMinutes =
    lookback?.maxAgeMinutes ?? QUICKTIX_DEFAULT_LOOKBACK_MAX_AGE_MINUTES;
  if (!Number.isInteger(maxEvents) || maxEvents < 0) {
    throw new QuickTixError(
      "invalid_configuration",
      "lookback.maxEvents must be a whole number of zero or more",
    );
  }
  assertPositive(maxAgeMinutes, "lookback.maxAgeMinutes");
  return { maxEvents, maxAgeMinutes };
}

function resolveRetention(
  retention: QuickTixServerConfig["retention"],
): number | null {
  if (retention?.logDays === null) return null;
  const logDays = retention?.logDays ?? QUICKTIX_DEFAULT_RETENTION_LOG_DAYS;
  assertPositive(logDays, "retention.logDays");
  return logDays;
}

function assertPositive(value: number, field: string): void {
  if (Number.isFinite(value) && value > 0) return;
  throw new QuickTixError(
    "invalid_configuration",
    `${field} must be greater than zero`,
  );
}
