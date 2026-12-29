import { quickTixToErrorDetails } from "../shared/quickTixFingerprint";
import { quickTixCreateIdentifier } from "../shared/quickTixIdentifiers";
import type {
  QuickTixErrorDetails,
  QuickTixErrorReportResult,
} from "../shared/quickTixTypes";
import { quickTixIsIdentified } from "./quickTixAccess";
import { quickTixStoreLogEvents } from "./quickTixLogService";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type {
  QuickTixCaller,
  QuickTixServerErrorContext,
} from "./quickTixServerTypes";
import { quickTixOpenOrGroupErrorTicket } from "./quickTixTicketCreation";
import {
  quickTixRedactErrorDetails,
  quickTixRequireRecord,
  quickTixValidateEnvironment,
  quickTixValidateErrorDetails,
} from "./quickTixValidation";

const NO_TICKET: QuickTixErrorReportResult = { ticketId: null, grouped: false };

export async function quickTixReceiveClientError(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  report: unknown,
): Promise<QuickTixErrorReportResult> {
  const { error, environment } = quickTixRequireRecord(report, "error report");
  const details = quickTixValidateErrorDetails(error, context.redactText);
  if (!context.triggers.clientError) return NO_TICKET;
  return quickTixOpenOrGroupErrorTicket(context, caller, {
    origin: "client_error",
    error: details,
    environment: quickTixValidateEnvironment(environment, context.redactText),
  });
}

/**
 * Never rejects. This runs inside the host app's own error handling, where a
 * second failure would hide the original one.
 */
export async function quickTixReceiveServerError(
  context: QuickTixServerContext,
  thrown: unknown,
  errorContext: QuickTixServerErrorContext,
): Promise<QuickTixErrorReportResult> {
  try {
    const caller: QuickTixCaller = {
      userId: errorContext.userId ?? null,
      anonymousId: errorContext.anonymousId ?? null,
      role: "user",
    };
    const error = quickTixRedactErrorDetails(
      quickTixToErrorDetails(thrown),
      context.redactText,
    );
    await logServerError(context, caller, error);
    if (!context.triggers.serverError) return NO_TICKET;
    return await quickTixOpenOrGroupErrorTicket(context, caller, {
      origin: "server_error",
      error,
      environment: quickTixValidateEnvironment(
        errorContext.environment,
        context.redactText,
      ),
    });
  } catch (failure) {
    context.reportInternalError(failure);
    return NO_TICKET;
  }
}

async function logServerError(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  error: QuickTixErrorDetails,
): Promise<void> {
  if (!quickTixIsIdentified(caller)) return;
  await quickTixStoreLogEvents(context, caller, [
    {
      eventId: quickTixCreateIdentifier(),
      sessionId: null,
      kind: "server_error",
      name: error.name || "Error",
      data: { message: error.message, stack: error.stack },
      occurredAt: context.clock().toISOString(),
    },
  ]);
}
