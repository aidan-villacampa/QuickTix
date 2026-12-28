import type { TixFixTicketStoredChanges } from "../adapters/TixFixStorageAdapter";
import { TixFixError } from "../shared/TixFixError";
import { tixFixCreateIdentifier } from "../shared/tixFixIdentifiers";
import type {
  TixFixJsonValue,
  TixFixTicket,
  TixFixTicketAttachment,
  TixFixTicketChanges,
  TixFixTicketComment,
  TixFixTicketHistoryEntry,
  TixFixTicketStatus,
  TixFixTicketUserView,
} from "../shared/tixFixTypes";
import {
  tixFixAssertMayChangeTicket,
  tixFixIsStaff,
  tixFixRequireVisibleTicket,
  tixFixToTicketView,
} from "./tixFixAccess";
import type { TixFixServerContext } from "./tixFixServerContext";
import type { TixFixCaller } from "./tixFixServerTypes";
import { tixFixCreateHistoryEntry } from "./tixFixTicketHistory";
import {
  tixFixValidateAttachmentInput,
  tixFixValidateCommentInput,
  tixFixValidateTicketChanges,
} from "./tixFixValidation";

export const TIXFIX_STATUS_TRANSITIONS: Record<
  TixFixTicketStatus,
  readonly TixFixTicketStatus[]
> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["open", "resolved", "closed"],
  resolved: ["closed", "reopened"],
  closed: ["reopened"],
  reopened: ["in_progress", "resolved", "closed"],
};

const INACTIVE_STATUSES: readonly TixFixTicketStatus[] = ["resolved", "closed"];

export async function tixFixApplyTicketChanges(
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticketId: string,
  requestedChanges: unknown,
): Promise<TixFixTicket | TixFixTicketUserView> {
  const requested = tixFixValidateTicketChanges(requestedChanges);
  const ticket = await tixFixRequireVisibleTicket(context, caller, ticketId);
  tixFixAssertMayChangeTicket(caller, requested);
  const changes = selectActualChanges(ticket, requested);
  if (Object.keys(changes).length === 0) {
    return tixFixToTicketView(caller, ticket);
  }
  assertStatusTransition(ticket.status, changes.status);

  const storedChanges = buildStoredChanges(context, ticket, changes);
  await writeTicketChanges(context, ticketId, storedChanges);
  const historyEntries = listChangedFields(changes).map(([field, nextValue]) =>
    tixFixCreateHistoryEntry(context, caller, ticketId, {
      field,
      previousValue: ticket[field],
      nextValue,
    }),
  );
  await context.storage.tixFixInsertTicketHistoryEntries(historyEntries);

  const updated = { ...ticket, ...storedChanges };
  await emitUpdate(context, ticket, updated, historyEntries);
  return tixFixToTicketView(caller, updated);
}

export async function tixFixAppendComment(
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticketId: string,
  input: unknown,
): Promise<TixFixTicketComment> {
  const { body, visibility } = tixFixValidateCommentInput(input);
  const ticket = await tixFixRequireVisibleTicket(context, caller, ticketId);
  if (visibility === "internal" && !tixFixIsStaff(caller)) {
    throw new TixFixError("forbidden", "Users may not write internal notes");
  }
  const comment: TixFixTicketComment = {
    commentId: tixFixCreateIdentifier(),
    ticketId,
    authorId: caller.userId,
    authorRole: caller.role,
    body,
    visibility,
    createdAt: context.clock().toISOString(),
  };
  await context.storage.tixFixInsertTicketComment(comment);
  await recordAddition(context, caller, ticketId, "comment", comment.commentId);
  await context.hooks.emit("ticketCommentAdded", { ticket, comment });
  return comment;
}

export async function tixFixAppendAttachment(
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticketId: string,
  input: unknown,
): Promise<TixFixTicketAttachment> {
  const metadata = tixFixValidateAttachmentInput(input);
  const ticket = await tixFixRequireVisibleTicket(context, caller, ticketId);
  const attachment: TixFixTicketAttachment = {
    ...metadata,
    attachmentId: tixFixCreateIdentifier(),
    ticketId,
    uploadedById: caller.userId,
    createdAt: context.clock().toISOString(),
  };
  await context.storage.tixFixInsertTicketAttachment(attachment);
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
  ticket: TixFixTicket,
  requested: TixFixTicketChanges,
): TixFixTicketChanges {
  return Object.fromEntries(
    Object.entries(requested).filter(
      ([field, value]) =>
        JSON.stringify(ticket[field as keyof TixFixTicketChanges]) !==
        JSON.stringify(value),
    ),
  );
}

function listChangedFields(
  changes: TixFixTicketChanges,
): [keyof TixFixTicketChanges, TixFixJsonValue][] {
  return Object.entries(changes) as [
    keyof TixFixTicketChanges,
    TixFixJsonValue,
  ][];
}

function assertStatusTransition(
  current: TixFixTicketStatus,
  next: TixFixTicketStatus | undefined,
): void {
  if (next === undefined) return;
  if (TIXFIX_STATUS_TRANSITIONS[current].includes(next)) return;
  throw new TixFixError(
    "invalid_input",
    `A ticket cannot move from ${current} to ${next}`,
  );
}

function buildStoredChanges(
  context: TixFixServerContext,
  ticket: TixFixTicket,
  changes: TixFixTicketChanges,
): TixFixTicketStoredChanges {
  const updatedAt = context.clock().toISOString();
  if (changes.status === undefined) return { ...changes, updatedAt };
  const openFingerprint = INACTIVE_STATUSES.includes(changes.status)
    ? null
    : ticket.fingerprint;
  return { ...changes, openFingerprint, updatedAt };
}

async function writeTicketChanges(
  context: TixFixServerContext,
  ticketId: string,
  changes: TixFixTicketStoredChanges,
): Promise<void> {
  const outcome = await context.storage.tixFixUpdateTicket(ticketId, changes);
  if (outcome === "missing") {
    throw new TixFixError("not_found", "Ticket not found");
  }
  if (outcome === "conflict") {
    throw new TixFixError(
      "conflict",
      "Another open ticket already tracks this error",
    );
  }
}

async function emitUpdate(
  context: TixFixServerContext,
  previous: TixFixTicket,
  ticket: TixFixTicket,
  changes: TixFixTicketHistoryEntry[],
): Promise<void> {
  await context.hooks.emit("ticketUpdated", { ticket, changes });
  if (previous.status === ticket.status) return;
  await context.hooks.emit("ticketStatusChanged", {
    ticket,
    previousStatus: previous.status,
  });
}

function recordAddition(
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticketId: string,
  field: "comment" | "attachment",
  recordId: string,
): Promise<void> {
  const change = { field, previousValue: null, nextValue: recordId };
  return context.storage.tixFixInsertTicketHistoryEntries([
    tixFixCreateHistoryEntry(context, caller, ticketId, change),
  ]);
}
