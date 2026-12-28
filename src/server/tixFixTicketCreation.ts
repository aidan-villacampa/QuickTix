import {
  TIXFIX_MAX_BODY_LENGTH,
  TIXFIX_MAX_DUPLICATE_RESOLUTION_ATTEMPTS,
  TIXFIX_MAX_TITLE_LENGTH,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import { tixFixCreateFingerprint } from "../shared/tixFixFingerprint";
import { tixFixCreateIdentifier } from "../shared/tixFixIdentifiers";
import { tixFixCleanText } from "../shared/tixFixJson";
import type {
  TixFixErrorDetails,
  TixFixErrorReportResult,
  TixFixJsonObject,
  TixFixSubmitTicketInput,
  TixFixTicket,
} from "../shared/tixFixTypes";
import { tixFixReadLookbackTrail } from "./tixFixLogService";
import type { TixFixServerContext } from "./tixFixServerContext";
import type { TixFixCaller } from "./tixFixServerTypes";
import { tixFixCreateHistoryEntry } from "./tixFixTicketHistory";
import { tixFixValidateTicketInput } from "./tixFixValidation";

export interface TixFixErrorTicketRequest {
  origin: "client_error" | "server_error";
  error: TixFixErrorDetails;
  environment: TixFixJsonObject;
}

type TicketDraft = Required<TixFixSubmitTicketInput> &
  Pick<TixFixTicket, "origin" | "fingerprint">;

export async function tixFixSubmitUserTicket(
  context: TixFixServerContext,
  caller: TixFixCaller,
  input: unknown,
): Promise<TixFixTicket> {
  if (!context.triggers.userSubmitted) {
    throw new TixFixError("forbidden", "Ticket submission is switched off");
  }
  const ticket = buildTicket(context, caller, {
    ...tixFixValidateTicketInput(input),
    origin: "user_submitted",
    fingerprint: null,
  });
  await context.storage.tixFixInsertTicket(ticket);
  await completeNewTicket(context, caller, ticket);
  return ticket;
}

/** Adds the error to its open ticket, or opens one when there is none. */
export async function tixFixOpenOrGroupErrorTicket(
  context: TixFixServerContext,
  caller: TixFixCaller,
  request: TixFixErrorTicketRequest,
): Promise<TixFixErrorReportResult> {
  const fingerprint = await tixFixCreateFingerprint(request.error);
  // Another request can open or close the ticket between the two storage calls.
  for (
    let attempt = 0;
    attempt < TIXFIX_MAX_DUPLICATE_RESOLUTION_ATTEMPTS;
    attempt += 1
  ) {
    const existing = await context.storage.tixFixRecordTicketOccurrence({
      openFingerprint: fingerprint,
      affectedUserId: caller.userId,
      occurredAt: context.clock().toISOString(),
    });
    if (existing) {
      await context.hooks.emit("ticketRecurred", { ticket: existing });
      return { ticketId: existing.ticketId, grouped: true };
    }
    const ticket = buildErrorTicket(context, caller, request, fingerprint);
    const outcome = await context.storage.tixFixInsertTicket(ticket);
    if (outcome === "written") {
      await completeNewTicket(context, caller, ticket);
      return { ticketId: ticket.ticketId, grouped: false };
    }
  }
  throw new TixFixError(
    "conflict",
    "The error could not be grouped; try again",
  );
}

function buildErrorTicket(
  context: TixFixServerContext,
  caller: TixFixCaller,
  { origin, error, environment }: TixFixErrorTicketRequest,
  fingerprint: string,
): TixFixTicket {
  const summary = `${error.name}: ${error.message}`;
  return buildTicket(context, caller, {
    title: tixFixCleanText(summary.slice(0, TIXFIX_MAX_TITLE_LENGTH)),
    description: tixFixCleanText(
      (error.stack ?? summary).slice(0, TIXFIX_MAX_BODY_LENGTH),
    ),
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
  context: TixFixServerContext,
  caller: TixFixCaller,
  draft: TicketDraft,
): TixFixTicket {
  const now = context.clock().toISOString();
  return {
    ...draft,
    ticketId: tixFixCreateIdentifier(),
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
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticket: TixFixTicket,
): Promise<void> {
  // The ticket is already saved, so losing its trail or first history entry
  // must not make the reporter think that submitting it failed.
  try {
    const trail = await tixFixReadLookbackTrail(context, caller);
    await context.storage.tixFixInsertTicketTrailEvents(ticket.ticketId, trail);
    await context.storage.tixFixInsertTicketHistoryEntries([
      tixFixCreateHistoryEntry(context, caller, ticket.ticketId, {
        field: "created",
        previousValue: null,
        nextValue: ticket.origin,
      }),
    ]);
  } catch (error) {
    context.reportInternalError(error);
  }
  await context.hooks.emit("ticketCreated", { ticket });
}
