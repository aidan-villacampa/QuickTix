import {
  QUICKTIX_CLIENT_ERROR_REPORT_COOLDOWN_MILLISECONDS,
  QUICKTIX_CLIENT_MAX_TRACKED_ERROR_REPORTS,
  QUICKTIX_ROUTE_ERROR_REPORTS,
} from "../shared/quickTixConstants";
import {
  quickTixBuildFingerprintSource,
  quickTixToErrorDetails,
} from "../shared/quickTixFingerprint";
import type {
  QuickTixErrorDetails,
  QuickTixErrorReportResult,
  QuickTixLogEventInput,
} from "../shared/quickTixTypes";
import type { QuickTixClientRuntime } from "./quickTixClientRuntime";

export interface QuickTixErrorReporter {
  /** Logs the error only. */
  log(thrown: unknown): void;
  /** Logs the error and reports it as a ticket. Never rejects. */
  report(thrown: unknown): Promise<QuickTixErrorReportResult>;
}

const NO_TICKET: QuickTixErrorReportResult = { ticketId: null, grouped: false };

export function createQuickTixErrorReporter(
  runtime: QuickTixClientRuntime,
): QuickTixErrorReporter {
  const isCoolingDown = createCooldown();
  const logError = (thrown: unknown) => {
    const { name, message, stack } = quickTixToErrorDetails(thrown);
    return runtime.record("error", name, { message, stack });
  };
  return {
    log: logError,
    async report(thrown) {
      try {
        const owner = runtime.identity.getOwner();
        const event = logError(thrown);
        if (!event) return NO_TICKET;
        const error = readErrorDetails(event);
        if (isCoolingDown(quickTixBuildFingerprintSource(error)))
          return NO_TICKET;
        // The ticket copies the stored log, so the log has to arrive first.
        await runtime.buffer.flush();
        return await runtime.sendRequest<QuickTixErrorReportResult>({
          method: "POST",
          path: `/${QUICKTIX_ROUTE_ERROR_REPORTS}`,
          owner,
          body: { error, environment: runtime.readEnvironment() },
        });
      } catch (failure) {
        runtime.reportInternalError(failure);
        return NO_TICKET;
      }
    },
  };
}

/** Uses the logged event, so the report has passed every redaction step. */
function readErrorDetails({
  name,
  data,
}: QuickTixLogEventInput): QuickTixErrorDetails {
  const { message, stack } = data;
  return {
    name,
    message: typeof message === "string" ? message : "",
    stack: typeof stack === "string" ? stack : null,
  };
}

/** An error thrown in a loop must not send one request per iteration. */
function createCooldown(): (fingerprintSource: string) => boolean {
  const lastReportedAt = new Map<string, number>();
  return (fingerprintSource) => {
    const now = Date.now();
    const previous = lastReportedAt.get(fingerprintSource);
    const isWithinCooldown =
      previous !== undefined &&
      now - previous < QUICKTIX_CLIENT_ERROR_REPORT_COOLDOWN_MILLISECONDS;
    if (isWithinCooldown) return true;
    if (lastReportedAt.size >= QUICKTIX_CLIENT_MAX_TRACKED_ERROR_REPORTS) {
      lastReportedAt.clear();
    }
    lastReportedAt.set(fingerprintSource, now);
    return false;
  };
}
