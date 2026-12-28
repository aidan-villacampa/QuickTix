import {
  TIXFIX_CLIENT_ERROR_REPORT_COOLDOWN_MILLISECONDS,
  TIXFIX_CLIENT_MAX_TRACKED_ERROR_REPORTS,
  TIXFIX_ROUTE_ERROR_REPORTS,
} from "../shared/tixFixConstants";
import {
  tixFixBuildFingerprintSource,
  tixFixToErrorDetails,
} from "../shared/tixFixFingerprint";
import type {
  TixFixErrorDetails,
  TixFixErrorReportResult,
  TixFixLogEventInput,
} from "../shared/tixFixTypes";
import type { TixFixClientRuntime } from "./tixFixClientRuntime";

export interface TixFixErrorReporter {
  /** Logs the error only. */
  log(thrown: unknown): void;
  /** Logs the error and reports it as a ticket. Never rejects. */
  report(thrown: unknown): Promise<TixFixErrorReportResult>;
}

const NO_TICKET: TixFixErrorReportResult = { ticketId: null, grouped: false };

export function createTixFixErrorReporter(
  runtime: TixFixClientRuntime,
): TixFixErrorReporter {
  const isCoolingDown = createCooldown();
  const logError = (thrown: unknown) => {
    const { name, message, stack } = tixFixToErrorDetails(thrown);
    return runtime.record("error", name, { message, stack });
  };
  return {
    log: logError,
    async report(thrown) {
      try {
        const event = logError(thrown);
        if (!event) return NO_TICKET;
        const error = readErrorDetails(event);
        if (isCoolingDown(tixFixBuildFingerprintSource(error)))
          return NO_TICKET;
        // The ticket copies the stored log, so the log has to arrive first.
        await runtime.buffer.flush();
        return await runtime.sendRequest<TixFixErrorReportResult>({
          method: "POST",
          path: `/${TIXFIX_ROUTE_ERROR_REPORTS}`,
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
}: TixFixLogEventInput): TixFixErrorDetails {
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
      now - previous < TIXFIX_CLIENT_ERROR_REPORT_COOLDOWN_MILLISECONDS;
    if (isWithinCooldown) return true;
    if (lastReportedAt.size >= TIXFIX_CLIENT_MAX_TRACKED_ERROR_REPORTS) {
      lastReportedAt.clear();
    }
    lastReportedAt.set(fingerprintSource, now);
    return false;
  };
}
