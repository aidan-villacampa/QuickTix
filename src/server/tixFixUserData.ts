import type {
  TixFixIdentityScope,
  TixFixTicketPosition,
  TixFixTicketQuery,
} from "../adapters/TixFixStorageAdapter";
import { TIXFIX_MAX_TICKET_PAGE_SIZE } from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import type { TixFixIdentityLink, TixFixTicket } from "../shared/tixFixTypes";
import { tixFixResolveUserScope } from "./tixFixAccess";
import type { TixFixServerContext } from "./tixFixServerContext";
import type {
  TixFixCaller,
  TixFixUserDataDeletion,
  TixFixUserDataExport,
} from "./tixFixServerTypes";
import { tixFixReadTicketDetails } from "./tixFixTicketReads";
import { tixFixRequireIdentifier } from "./tixFixValidation";

/** Links the caller's anonymous history to the user they are logged in as. */
export async function tixFixLinkCallerIdentity(
  context: TixFixServerContext,
  { userId, anonymousId }: TixFixCaller,
  claimedUserId?: unknown,
): Promise<TixFixIdentityLink> {
  if (userId === null) {
    throw new TixFixError("forbidden", "Log in before linking an identity");
  }
  if (anonymousId === null) {
    throw new TixFixError("invalid_input", "An anonymous ID is required");
  }
  if (claimedUserId !== undefined && claimedUserId !== userId) {
    throw new TixFixError(
      "forbidden",
      "The user ID does not match the logged-in user",
    );
  }
  const link = await context.storage.tixFixInsertIdentityLink({
    anonymousId,
    userId,
    linkedAt: context.clock().toISOString(),
  });
  if (link.userId !== userId) {
    throw new TixFixError(
      "conflict",
      "This anonymous ID already belongs to another user",
    );
  }
  await context.hooks.emit("identityLinked", { link });
  return link;
}

/** Collects one user's data, leaving out internal notes written about them. */
export async function tixFixCollectUserData(
  context: TixFixServerContext,
  requestedUserId: string,
): Promise<TixFixUserDataExport> {
  const userId = tixFixRequireIdentifier(requestedUserId, "userId");
  const scope = await tixFixResolveUserScope(context, userId);
  const caller: TixFixCaller = { userId, anonymousId: null, role: "user" };
  const reported = await listAllTickets(context, { reporterScope: scope });
  const tickets = await Promise.all(
    reported.map(async ({ ticketId }) => ({
      ...(await tixFixReadTicketDetails(context, caller, ticketId)),
      trail: await context.storage.tixFixListTicketTrailEvents(ticketId),
    })),
  );
  const logEvents = await context.storage.tixFixListLogEvents({
    scope,
    occurredSince: null,
    limit: null,
  });
  return { userId, anonymousIds: scope.anonymousIds, logEvents, tickets };
}

/** Deletes one user's logs and tickets. Safe to run again if it is interrupted. */
export async function tixFixEraseUserData(
  context: TixFixServerContext,
  requestedUserId: string,
): Promise<TixFixUserDataDeletion> {
  const userId = tixFixRequireIdentifier(requestedUserId, "userId");
  const { storage } = context;
  const scope = await tixFixResolveUserScope(context, userId);
  const deletedTickets = await deleteReportedTickets(context, scope);
  await removeFromAffectedUsers(context, userId);
  const deletedLogEvents = await storage.tixFixDeleteLogEventsForScope(scope);
  // Links go last: a second run needs them to find the anonymous records.
  await storage.tixFixDeleteIdentityLinksForUser(userId);
  return { deletedLogEvents, deletedTickets };
}

async function listAllTickets(
  context: TixFixServerContext,
  query: Omit<TixFixTicketQuery, "after" | "limit">,
): Promise<TixFixTicket[]> {
  const tickets: TixFixTicket[] = [];
  let after: TixFixTicketPosition | undefined;
  do {
    const page = await context.storage.tixFixListTickets({
      ...query,
      ...(after && { after }),
      limit: TIXFIX_MAX_TICKET_PAGE_SIZE,
    });
    tickets.push(...page);
    after =
      page.length === TIXFIX_MAX_TICKET_PAGE_SIZE ? page.at(-1) : undefined;
  } while (after);
  return tickets;
}

async function deleteReportedTickets(
  context: TixFixServerContext,
  reporterScope: TixFixIdentityScope,
): Promise<number> {
  const tickets = await listAllTickets(context, { reporterScope });
  for (const { ticketId } of tickets) {
    await context.storage.tixFixDeleteTicket(ticketId);
  }
  return tickets.length;
}

async function removeFromAffectedUsers(
  context: TixFixServerContext,
  userId: string,
): Promise<void> {
  const tickets = await listAllTickets(context, { affectedUserId: userId });
  for (const { ticketId, affectedUserIds } of tickets) {
    await context.storage.tixFixUpdateTicket(ticketId, {
      affectedUserIds: affectedUserIds.filter((id) => id !== userId),
    });
  }
}
