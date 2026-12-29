import {
  QUICKTIX_MAX_BODY_LENGTH,
  QUICKTIX_MAX_DUPLICATE_RESOLUTION_ATTEMPTS,
  QUICKTIX_MAX_TITLE_LENGTH,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import { quickTixCreateFingerprint } from "../shared/quickTixFingerprint";
import { quickTixCreateIdentifier } from "../shared/quickTixIdentifiers";
import { quickTixRedactBoundedText } from "../shared/quickTixRedaction";
import type {
  QuickTixErrorDetails,
  QuickTixErrorReportResult,
  QuickTixJsonObject,
  QuickTixSubmitTicketInput,
  QuickTixTicket,
} from "../shared/quickTixTypes";
import { quickTixIsIdentified, quickTixIsStaff } from "./quickTixAccess";
import { quickTixReadLookbackTrail } from "./quickTixLogService";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type { QuickTixCaller } from "./quickTixServerTypes";
import { quickTixCreateHistoryEntry } from "./quickTixTicketHistory";
import { quickTixValidateTicketInput } from "./quickTixValidation";

export interface QuickTixErrorTicketRequest {
  origin: "client_error" | "server_error";
  error: QuickTixErrorDetails;
  environment: QuickTixJsonObject;
}

type TicketDraft = Required<QuickTixSubmitTicketInput> &
  Pick<QuickTixTicket, "origin" | "fingerprint">;

export async function quickTixSubmitUserTicket(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  input: unknown,
): Promise<QuickTixTicket> {
  if (!context.triggers.userSubmitted) {
    throw new QuickTixError("forbidden", "Ticket submission is switched off");
  }
  assertCanOwnTicket(caller);
  const ticket = buildTicket(context, caller, {
    ...quickTixValidateTicketInput(input, context.redactText),
    origin: "user_submitted",
    fingerprint: null,
  });
  await context.storage.quickTixInsertTicket(ticket);
  await completeNewTicket(context, caller, ticket);
  return ticket;
}

/** A ticket without an owner could never be read by whoever submitted it. */
function assertCanOwnTicket(caller: QuickTixCaller): void {
  if (quickTixIsStaff(caller) || quickTixIsIdentified(caller)) return;
  throw new QuickTixError(
    "invalid_input",
    "A ticket needs a user ID or an anonymous ID",
  );
}

/** Adds the error to its open ticket, or opens one when there is none. */
export async function quickTixOpenOrGroupErrorTicket(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  request: QuickTixErrorTicketRequest,
): Promise<QuickTixErrorReportResult> {
  const fingerprint = await quickTixCreateFingerprint(request.error);
  // Another request can open or close the ticket between the two storage calls.
  for (
    let attempt = 0;
    attempt < QUICKTIX_MAX_DUPLICATE_RESOLUTION_ATTEMPTS;
    attempt += 1
  ) {
    const existing = await context.storage.quickTixRecordTicketOccurrence({
      openFingerprint: fingerprint,
      affectedUserId: caller.userId,
      occurredAt: context.clock().toISOString(),
    });
    if (existing) {
      await context.hooks.emit("ticketRecurred", { ticket: existing });
      return { ticketId: existing.ticketId, grouped: true };
    }
    const ticket = buildErrorTicket(context, caller, request, fingerprint);
    const outcome = await context.storage.quickTixInsertTicket(ticket);
    if (outcome === "written") {
      await completeNewTicket(context, caller, ticket);
      return { ticketId: ticket.ticketId, grouped: false };
    }
  }
  throw new QuickTixError(
    "conflict",
    "The error could not be grouped; try again",
  );
}

function buildErrorTicket(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  { origin, error, environment }: QuickTixErrorTicketRequest,
  fingerprint: string,
): QuickTixTicket {
  const summary = `${error.name}: ${error.message}`;
  // Joining the parts can form a secret that neither part showed by itself.
  const redact = (text: string, maxLength: number) =>
    quickTixRedactBoundedText(text, maxLength, context.redactText);
  return buildTicket(context, caller, {
    title: redact(summary, QUICKTIX_MAX_TITLE_LENGTH),
    description: redact(error.stack ?? summary, QUICKTIX_MAX_BODY_LENGTH),
    priority: "normal",
    severity: "major",
    category: null,
    tags: [],
    environment,
    origin,
    fingerprint,
  });
}

function buildTicket(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  draft: TicketDraft,
): QuickTixTicket {
  const now = context.clock().toISOString();
  return {
    ...draft,
    ticketId: quickTixCreateIdentifier(),
    status: "open",
    reporterUserId: caller.userId,
    reporterAnonymousId: caller.anonymousId,
    assigneeId: null,
    openFingerprint: draft.fingerprint,
    occurrenceCount: 1,
    affectedUserIds: caller.userId === null ? [] : [caller.userId],
    externalIssueUrl: null,
    createdAt: now,
    updatedAt: now,
    lastOccurredAt: now,
  };
}

async function completeNewTicket(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticket: QuickTixTicket,
): Promise<void> {
  const { storage } = context;
  const { ticketId, origin } = ticket;
  const createdEntry = quickTixCreateHistoryEntry(context, caller, ticketId, {
    field: "created",
    previousValue: null,
    nextValue: origin,
  });
  // The ticket is already saved, so losing its first history entry or trail
  // must not make the reporter think that submitting it failed. Each is stored
  // by itself, so that losing one does not lose the other.
  const results = await Promise.allSettled([
    storage.quickTixInsertTicketHistoryEntries([createdEntry]),
    quickTixReadLookbackTrail(context, caller).then((trail) =>
      storage.quickTixInsertTicketTrailEvents(ticketId, trail),
    ),
  ]);
  for (const result of results) {
    if (result.status === "fulfilled") continue;
    context.reportInternalError(result.reason);
  }
  await context.hooks.emit("ticketCreated", { ticket });
}
