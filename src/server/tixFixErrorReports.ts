import { tixFixToErrorDetails } from "../shared/tixFixFingerprint";
import { tixFixCreateIdentifier } from "../shared/tixFixIdentifiers";
import type {
  TixFixErrorDetails,
  TixFixErrorReportResult,
} from "../shared/tixFixTypes";
import { tixFixStoreLogEvents } from "./tixFixLogService";
import type { TixFixServerContext } from "./tixFixServerContext";
import type {
  TixFixCaller,
  TixFixServerErrorContext,
} from "./tixFixServerTypes";
import { tixFixOpenOrGroupErrorTicket } from "./tixFixTicketCreation";
import {
  tixFixRedactErrorDetails,
  tixFixRequireRecord,
  tixFixValidateEnvironment,
  tixFixValidateErrorDetails,
} from "./tixFixValidation";

const NO_TICKET: TixFixErrorReportResult = { ticketId: null, grouped: false };

export async function tixFixReceiveClientError(
  context: TixFixServerContext,
  caller: TixFixCaller,
  report: unknown,
): Promise<TixFixErrorReportResult> {
  const { error, environment } = tixFixRequireRecord(report, "error report");
  const details = tixFixValidateErrorDetails(error);
  if (!context.triggers.clientError) return NO_TICKET;
  return tixFixOpenOrGroupErrorTicket(context, caller, {
    origin: "client_error",
    error: details,
    environment: tixFixValidateEnvironment(environment),
  });
}

/**
 * Never rejects. This runs inside the host app's own error handling, where a
 * second failure would hide the original one.
 */
export async function tixFixReceiveServerError(
  context: TixFixServerContext,
  thrown: unknown,
  errorContext: TixFixServerErrorContext,
): Promise<TixFixErrorReportResult> {
  try {
    const caller: TixFixCaller = {
      userId: errorContext.userId ?? null,
      anonymousId: errorContext.anonymousId ?? null,
      role: "user",
    };
    const error = tixFixRedactErrorDetails(tixFixToErrorDetails(thrown));
    await logServerError(context, caller, error);
    if (!context.triggers.serverError) return NO_TICKET;
    return await tixFixOpenOrGroupErrorTicket(context, caller, {
      origin: "server_error",
      error,
      environment: tixFixValidateEnvironment(errorContext.environment),
    });
  } catch (failure) {
    context.reportInternalError(failure);
    return NO_TICKET;
  }
}

async function logServerError(
  context: TixFixServerContext,
  caller: TixFixCaller,
  error: TixFixErrorDetails,
): Promise<void> {
  if (caller.userId === null && caller.anonymousId === null) return;
  await tixFixStoreLogEvents(context, caller, [
    {
      eventId: tixFixCreateIdentifier(),
      sessionId: null,
      kind: "server_error",
      name: error.name || "Error",
      data: { message: error.message, stack: error.stack },
      occurredAt: context.clock().toISOString(),
    },
  ]);
}
