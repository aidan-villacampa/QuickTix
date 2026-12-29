import type { QuickTixIdentityScope } from "../adapters/QuickTixStorageAdapter";
import { QuickTixError } from "../shared/QuickTixError";
import type {
  QuickTixTicket,
  QuickTixTicketChanges,
  QuickTixTicketUserView,
} from "../shared/quickTixTypes";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type { QuickTixCaller } from "./quickTixServerTypes";

/** For trusted host code, such as jobs and integrations. Has full access. */
export const QUICKTIX_SYSTEM_CALLER: QuickTixCaller = Object.freeze({
  userId: null,
  anonymousId: null,
  role: "developer",
});

export function quickTixIsStaff(caller: QuickTixCaller): boolean {
  return caller.role !== "user";
}

export function quickTixIsIdentified(caller: QuickTixCaller): boolean {
  return caller.userId !== null || caller.anonymousId !== null;
}

export async function quickTixResolveUserScope(
  context: QuickTixServerContext,
  userId: string,
): Promise<QuickTixIdentityScope> {
  const anonymousIds =
    await context.storage.quickTixListLinkedAnonymousIds(userId);
  return { userId, anonymousIds };
}

export async function quickTixResolveCallerScope(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
): Promise<QuickTixIdentityScope> {
  if (caller.userId !== null) {
    return quickTixResolveUserScope(context, caller.userId);
  }
  return {
    userId: null,
    anonymousIds: caller.anonymousId === null ? [] : [caller.anonymousId],
  };
}

/**
 * What a caller may read. Linking an anonymous ID to a user ends its use as a
 * credential, because other tabs and people may still hold it.
 */
export async function quickTixResolveReadableScope(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
): Promise<QuickTixIdentityScope> {
  const scope = await quickTixResolveCallerScope(context, caller);
  if (caller.userId !== null || caller.anonymousId === null) return scope;
  const link = await context.storage.quickTixGetIdentityLink(
    caller.anonymousId,
  );
  return link ? { userId: null, anonymousIds: [] } : scope;
}

/** Loads a ticket, reporting one the caller may not see as not found. */
export async function quickTixRequireVisibleTicket(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
): Promise<QuickTixTicket> {
  const ticket = await context.storage.quickTixGetTicket(ticketId);
  if (ticket && (await isTicketVisible(context, caller, ticket))) return ticket;
  throw new QuickTixError("not_found", "Ticket not found");
}

export function quickTixAssertMayChangeTicket(
  caller: QuickTixCaller,
  changes: QuickTixTicketChanges,
): void {
  if (quickTixIsStaff(caller)) return;
  const { status, ...staffOnlyChanges } = changes;
  const isAllowedStatus =
    status === undefined || status === "closed" || status === "reopened";
  if (isAllowedStatus && Object.keys(staffOnlyChanges).length === 0) return;
  throw new QuickTixError(
    "forbidden",
    "Users may only close or reopen their own tickets",
  );
}

export function quickTixToTicketView(
  caller: QuickTixCaller,
  ticket: QuickTixTicket,
): QuickTixTicket | QuickTixTicketUserView {
  if (quickTixIsStaff(caller)) return ticket;
  const {
    fingerprint,
    openFingerprint,
    affectedUserIds,
    externalIssueUrl,
    ...userView
  } = ticket;
  return userView;
}

async function isTicketVisible(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticket: QuickTixTicket,
): Promise<boolean> {
  if (quickTixIsStaff(caller)) return true;
  if (ticket.reporterUserId !== null) {
    return ticket.reporterUserId === caller.userId;
  }
  const { anonymousIds } = await quickTixResolveReadableScope(context, caller);
  return (
    ticket.reporterAnonymousId !== null &&
    anonymousIds.includes(ticket.reporterAnonymousId)
  );
}
