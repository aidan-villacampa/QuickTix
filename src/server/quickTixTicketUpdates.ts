import type { QuickTixTicketStoredChanges } from "../adapters/QuickTixStorageAdapter";
import { QUICKTIX_MAX_TICKET_UPDATE_ATTEMPTS } from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import type {
  QuickTixJsonValue,
  QuickTixTicket,
  QuickTixTicketAttachment,
  QuickTixTicketChanges,
  QuickTixTicketComment,
  QuickTixTicketHistoryEntry,
  QuickTixTicketStatus,
  QuickTixTicketUserView,
} from "../shared/quickTixTypes";
import {
  quickTixAssertMayChangeTicket,
  quickTixIsStaff,
  quickTixRequireVisibleTicket,
  quickTixToTicketView,
} from "./quickTixAccess";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type { QuickTixCaller } from "./quickTixServerTypes";
import { quickTixCreateHistoryEntry } from "./quickTixTicketHistory";
import {
  quickTixValidateAttachmentInput,
  quickTixValidateCommentInput,
  quickTixValidateTicketChanges,
} from "./quickTixValidation";

export const QUICKTIX_STATUS_TRANSITIONS: Record<
  QuickTixTicketStatus,
  readonly QuickTixTicketStatus[]
> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["open", "resolved", "closed"],
  resolved: ["closed", "reopened"],
  closed: ["reopened"],
  reopened: ["in_progress", "resolved", "closed"],
};

const INACTIVE_STATUSES: readonly QuickTixTicketStatus[] = [
  "resolved",
  "closed",
];

export async function quickTixApplyTicketChanges(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
  requestedChanges: unknown,
): Promise<QuickTixTicket | QuickTixTicketUserView> {
  const requested = quickTixValidateTicketChanges(
    requestedChanges,
    context.redactText,
  );
  // Another request can change the ticket between reading and writing it.
  for (
    let attempt = 0;
    attempt < QUICKTIX_MAX_TICKET_UPDATE_ATTEMPTS;
    attempt += 1
  ) {
    const ticket = await quickTixRequireVisibleTicket(
      context,
      caller,
      ticketId,
    );
    quickTixAssertMayChangeTicket(caller, requested);
    const updated = await tryChanges(context, caller, ticket, requested);
    if (updated) return quickTixToTicketView(caller, updated);
  }
  throw new QuickTixError(
    "conflict",
    "The ticket keeps changing; try again later",
  );
}

export async function quickTixAppendComment(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
  input: unknown,
): Promise<QuickTixTicketComment> {
  const content = quickTixValidateCommentInput(input, context.redactText);
  const ticket = await quickTixRequireVisibleTicket(context, caller, ticketId);
  if (content.visibility === "internal" && !quickTixIsStaff(caller)) {
    throw new QuickTixError("forbidden", "Users may not write internal notes");
  }
  const comment: QuickTixTicketComment = {
    ...content,
    ticketId,
    authorId: caller.userId,
    authorRole: caller.role,
    createdAt: context.clock().toISOString(),
  };
  const outcome = await context.storage.quickTixInsertTicketComment(
    comment,
    describeAddition(context, caller, ticketId, "comment", comment.commentId),
  );
  if (outcome === "duplicate") {
    const stored = await context.storage.quickTixListTicketComments(ticketId);
    return requireSameRecord(stored, comment);
  }
  if (outcome === "missing") throw ticketNotFound();
  await context.hooks.emit("ticketCommentAdded", { ticket, comment });
  return comment;
}

export async function quickTixAppendAttachment(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
  input: unknown,
): Promise<QuickTixTicketAttachment> {
  const metadata = quickTixValidateAttachmentInput(input, context.redactText);
  const ticket = await quickTixRequireVisibleTicket(context, caller, ticketId);
  const attachment: QuickTixTicketAttachment = {
    ...metadata,
    ticketId,
    uploadedById: caller.userId,
    createdAt: context.clock().toISOString(),
  };
  const { attachmentId } = attachment;
  const outcome = await context.storage.quickTixInsertTicketAttachment(
    attachment,
    describeAddition(context, caller, ticketId, "attachment", attachmentId),
  );
  if (outcome === "duplicate") {
    const stored =
      await context.storage.quickTixListTicketAttachments(ticketId);
    return requireSameRecord(stored, attachment);
  }
  if (outcome === "missing") throw ticketNotFound();
  await context.hooks.emit("ticketAttachmentAdded", { ticket, attachment });
  return attachment;
}

/** Returns the resulting ticket, or `null` if it changed since it was read. */
async function tryChanges(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticket: QuickTixTicket,
  requested: QuickTixTicketChanges,
): Promise<QuickTixTicket | null> {
  const requestedFields = selectActualChanges(ticket, requested);
  if (Object.keys(requestedFields).length === 0) return ticket;
  assertStatusTransition(ticket.status, requestedFields.status);

  const { ticketId } = ticket;
  const changedFields = listChangedFields(requestedFields);
  const changes = buildStoredChanges(context, ticket, requestedFields);
  const historyEntries = changedFields.map(([field, nextValue]) =>
    quickTixCreateHistoryEntry(context, caller, ticketId, {
      field,
      previousValue: ticket[field],
      nextValue,
    }),
  );
  const outcome = await context.storage.quickTixUpdateTicket({
    ticketId,
    // Only these fields, so that unrelated changes never get in the way.
    expected: Object.fromEntries(
      changedFields.map(([field]) => [field, ticket[field]]),
    ),
    changes,
    historyEntries,
  });
  if (outcome === "stale") return null;
  assertWritten(outcome);

  const updated = { ...ticket, ...changes };
  await emitUpdate(context, ticket, updated, historyEntries);
  return updated;
}

function selectActualChanges(
  ticket: QuickTixTicket,
  requested: QuickTixTicketChanges,
): QuickTixTicketChanges {
  return Object.fromEntries(
    Object.entries(requested).filter(
      ([field, value]) =>
        JSON.stringify(ticket[field as keyof QuickTixTicketChanges]) !==
        JSON.stringify(value),
    ),
  );
}

function listChangedFields(
  changes: QuickTixTicketChanges,
): [keyof QuickTixTicketChanges, QuickTixJsonValue][] {
  return Object.entries(changes) as [
    keyof QuickTixTicketChanges,
    QuickTixJsonValue,
  ][];
}

function assertStatusTransition(
  current: QuickTixTicketStatus,
  next: QuickTixTicketStatus | undefined,
): void {
  if (next === undefined) return;
  if (QUICKTIX_STATUS_TRANSITIONS[current].includes(next)) return;
  throw new QuickTixError(
    "invalid_input",
    `A ticket cannot move from ${current} to ${next}`,
  );
}

function buildStoredChanges(
  context: QuickTixServerContext,
  ticket: QuickTixTicket,
  changes: QuickTixTicketChanges,
): QuickTixTicketStoredChanges {
  const updatedAt = context.clock().toISOString();
  if (changes.status === undefined) return { ...changes, updatedAt };
  const openFingerprint = INACTIVE_STATUSES.includes(changes.status)
    ? null
    : ticket.fingerprint;
  return { ...changes, openFingerprint, updatedAt };
}

function assertWritten(outcome: "written" | "missing" | "conflict"): void {
  if (outcome === "missing") throw ticketNotFound();
  if (outcome === "conflict") {
    throw new QuickTixError(
      "conflict",
      "Another open ticket already tracks this error",
    );
  }
}

function ticketNotFound(): QuickTixError {
  return new QuickTixError("not_found", "Ticket not found");
}

/**
 * Finds what an earlier attempt of the same request stored. An ID that belongs
 * to anything else is refused without revealing what it belongs to.
 */
function requireSameRecord<StoredRecord extends { createdAt: string }>(
  stored: StoredRecord[],
  requested: StoredRecord,
): StoredRecord {
  const { createdAt, ...content } = requested;
  const match = stored.find((record) =>
    Object.entries(content).every(
      ([field, value]) => record[field as keyof StoredRecord] === value,
    ),
  );
  if (match) return match;
  throw new QuickTixError("conflict", "This ID is already in use");
}

async function emitUpdate(
  context: QuickTixServerContext,
  previous: QuickTixTicket,
  ticket: QuickTixTicket,
  changes: QuickTixTicketHistoryEntry[],
): Promise<void> {
  await context.hooks.emit("ticketUpdated", { ticket, changes });
  if (previous.status === ticket.status) return;
  await context.hooks.emit("ticketStatusChanged", {
    ticket,
    previousStatus: previous.status,
  });
}

function describeAddition(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
  field: "comment" | "attachment",
  recordId: string,
): QuickTixTicketHistoryEntry {
  const change = { field, previousValue: null, nextValue: recordId };
  return quickTixCreateHistoryEntry(context, caller, ticketId, change);
}
