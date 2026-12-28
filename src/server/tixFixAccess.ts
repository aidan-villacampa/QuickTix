import type { TixFixIdentityScope } from "../adapters/TixFixStorageAdapter";
import { TixFixError } from "../shared/TixFixError";
import type {
  TixFixTicket,
  TixFixTicketChanges,
  TixFixTicketUserView,
} from "../shared/tixFixTypes";
import type { TixFixServerContext } from "./tixFixServerContext";
import type { TixFixCaller } from "./tixFixServerTypes";

/** For trusted host code, such as jobs and integrations. Has full access. */
export const TIXFIX_SYSTEM_CALLER: TixFixCaller = Object.freeze({
  userId: null,
  anonymousId: null,
  role: "developer",
});

export function tixFixIsStaff(caller: TixFixCaller): boolean {
  return caller.role !== "user";
}

export async function tixFixResolveUserScope(
  context: TixFixServerContext,
  userId: string,
): Promise<TixFixIdentityScope> {
  const anonymousIds =
    await context.storage.tixFixListLinkedAnonymousIds(userId);
  return { userId, anonymousIds };
}

export async function tixFixResolveCallerScope(
  context: TixFixServerContext,
  caller: TixFixCaller,
): Promise<TixFixIdentityScope> {
  if (caller.userId !== null) {
    return tixFixResolveUserScope(context, caller.userId);
  }
  return {
    userId: null,
    anonymousIds: caller.anonymousId === null ? [] : [caller.anonymousId],
  };
}

/** Loads a ticket, reporting one the caller may not see as not found. */
export async function tixFixRequireVisibleTicket(
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticketId: string,
): Promise<TixFixTicket> {
  const ticket = await context.storage.tixFixGetTicket(ticketId);
  if (ticket && (await isTicketVisible(context, caller, ticket))) return ticket;
  throw new TixFixError("not_found", "Ticket not found");
}

export function tixFixAssertMayChangeTicket(
  caller: TixFixCaller,
  changes: TixFixTicketChanges,
): void {
  if (tixFixIsStaff(caller)) return;
  const { status, ...staffOnlyChanges } = changes;
  const isAllowedStatus =
    status === undefined || status === "closed" || status === "reopened";
  if (isAllowedStatus && Object.keys(staffOnlyChanges).length === 0) return;
  throw new TixFixError(
    "forbidden",
    "Users may only close or reopen their own tickets",
  );
}

export function tixFixToTicketView(
  caller: TixFixCaller,
  ticket: TixFixTicket,
): TixFixTicket | TixFixTicketUserView {
  if (tixFixIsStaff(caller)) return ticket;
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
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticket: TixFixTicket,
): Promise<boolean> {
  if (tixFixIsStaff(caller)) return true;
  if (ticket.reporterUserId !== null) {
    return ticket.reporterUserId === caller.userId;
  }
  const { anonymousIds } = await tixFixResolveCallerScope(context, caller);
  return (
    ticket.reporterAnonymousId !== null &&
    anonymousIds.includes(ticket.reporterAnonymousId)
  );
}
