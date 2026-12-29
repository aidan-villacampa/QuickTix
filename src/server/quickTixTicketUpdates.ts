import type { QuickTixTicketStoredChanges } from "../adapters/QuickTixStorageAdapter";
import { QuickTixError } from "../shared/QuickTixError";
import { quickTixCreateIdentifier } from "../shared/quickTixIdentifiers";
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
  const ticket = await quickTixRequireVisibleTicket(context, caller, ticketId);
  quickTixAssertMayChangeTicket(caller, requested);
  const changes = selectActualChanges(ticket, requested);
  if (Object.keys(changes).length === 0) {
    return quickTixToTicketView(caller, ticket);
  }
  assertStatusTransition(ticket.status, changes.status);

  const storedChanges = buildStoredChanges(context, ticket, changes);
  await writeTicketChanges(context, ticketId, storedChanges);
  const historyEntries = listChangedFields(changes).map(([field, nextValue]) =>
    quickTixCreateHistoryEntry(context, caller, ticketId, {
      field,
      previousValue: ticket[field],
      nextValue,
    }),
  );
  await context.storage.quickTixInsertTicketHistoryEntries(historyEntries);

  const updated = { ...ticket, ...storedChanges };
  await emitUpdate(context, ticket, updated, historyEntries);
  return quickTixToTicketView(caller, updated);
}

export async function quickTixAppendComment(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
  input: unknown,
): Promise<QuickTixTicketComment> {
  const { body, visibility } = quickTixValidateCommentInput(
    input,
    context.redactText,
  );
  const ticket = await quickTixRequireVisibleTicket(context, caller, ticketId);
  if (visibility === "internal" && !quickTixIsStaff(caller)) {
    throw new QuickTixError("forbidden", "Users may not write internal notes");
  }
  const comment: QuickTixTicketComment = {
    commentId: quickTixCreateIdentifier(),
    ticketId,
    authorId: caller.userId,
    authorRole: caller.role,
    body,
    visibility,
    createdAt: context.clock().toISOString(),
  };
  await context.storage.quickTixInsertTicketComment(comment);
  await recordAddition(context, caller, ticketId, "comment", comment.commentId);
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
    attachmentId: quickTixCreateIdentifier(),
    ticketId,
    uploadedById: caller.userId,
    createdAt: context.clock().toISOString(),
  };
  await context.storage.quickTixInsertTicketAttachment(attachment);
  await recordAddition(
    context,
    caller,
    ticketId,
    "attachment",
    attachment.attachmentId,
  );
  await context.hooks.emit("ticketAttachmentAdded", { ticket, attachment });
  return attachment;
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

async function writeTicketChanges(
  context: QuickTixServerContext,
  ticketId: string,
  changes: QuickTixTicketStoredChanges,
): Promise<void> {
  const outcome = await context.storage.quickTixUpdateTicket(ticketId, changes);
  if (outcome === "missing") {
    throw new QuickTixError("not_found", "Ticket not found");
  }
  if (outcome === "conflict") {
    throw new QuickTixError(
      "conflict",
      "Another open ticket already tracks this error",
    );
  }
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

function recordAddition(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
  field: "comment" | "attachment",
  recordId: string,
): Promise<void> {
  const change = { field, previousValue: null, nextValue: recordId };
  return context.storage.quickTixInsertTicketHistoryEntries([
    quickTixCreateHistoryEntry(context, caller, ticketId, change),
  ]);
}
