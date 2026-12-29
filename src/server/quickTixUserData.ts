import type {
  QuickTixIdentityScope,
  QuickTixTicketPosition,
  QuickTixTicketQuery,
} from "../adapters/QuickTixStorageAdapter";
import {
  QUICKTIX_MAX_TICKET_PAGE_SIZE,
  QUICKTIX_MAX_TICKET_UPDATE_ATTEMPTS,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import type {
  QuickTixIdentityLink,
  QuickTixTicket,
} from "../shared/quickTixTypes";
import { quickTixResolveUserScope } from "./quickTixAccess";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type {
  QuickTixCaller,
  QuickTixUserDataDeletion,
  QuickTixUserDataExport,
} from "./quickTixServerTypes";
import { quickTixReadTicketDetails } from "./quickTixTicketReads";
import { quickTixRequireIdentifier } from "./quickTixValidation";

/** Links the caller's anonymous history to the user they are logged in as. */
export async function quickTixLinkCallerIdentity(
  context: QuickTixServerContext,
  { userId, anonymousId }: QuickTixCaller,
  claimedUserId?: unknown,
): Promise<QuickTixIdentityLink> {
  if (userId === null) {
    throw new QuickTixError("forbidden", "Log in before linking an identity");
  }
  if (anonymousId === null) {
    throw new QuickTixError("invalid_input", "An anonymous ID is required");
  }
  if (claimedUserId !== undefined && claimedUserId !== userId) {
    throw new QuickTixError(
      "forbidden",
      "The user ID does not match the logged-in user",
    );
  }
  const link = await context.storage.quickTixInsertIdentityLink({
    anonymousId,
    userId,
    linkedAt: context.clock().toISOString(),
  });
  if (link.userId !== userId) {
    throw new QuickTixError(
      "conflict",
      "This anonymous ID already belongs to another user",
    );
  }
  await context.hooks.emit("identityLinked", { link });
  return link;
}

/** Collects one user's data, leaving out internal notes written about them. */
export async function quickTixCollectUserData(
  context: QuickTixServerContext,
  requestedUserId: string,
): Promise<QuickTixUserDataExport> {
  const userId = quickTixRequireIdentifier(requestedUserId, "userId");
  const scope = await quickTixResolveUserScope(context, userId);
  const caller: QuickTixCaller = { userId, anonymousId: null, role: "user" };
  const reported = await listAllTickets(context, { reporterScope: scope });
  const tickets = await Promise.all(
    reported.map(async ({ ticketId }) => ({
      ...(await quickTixReadTicketDetails(context, caller, ticketId)),
      trail: await context.storage.quickTixListTicketTrailEvents(ticketId),
    })),
  );
  const logEvents = await context.storage.quickTixListLogEvents({
    scope,
    occurredSince: null,
    limit: null,
  });
  return { userId, anonymousIds: scope.anonymousIds, logEvents, tickets };
}

/** Deletes one user's logs and tickets. Safe to run again if it is interrupted. */
export async function quickTixEraseUserData(
  context: QuickTixServerContext,
  requestedUserId: string,
): Promise<QuickTixUserDataDeletion> {
  const userId = quickTixRequireIdentifier(requestedUserId, "userId");
  const { storage } = context;
  const scope = await quickTixResolveUserScope(context, userId);
  const deletedTickets = await deleteReportedTickets(context, scope);
  await removeFromAffectedUsers(context, userId);
  const deletedLogEvents = await storage.quickTixDeleteLogEventsForScope(scope);
  // Links go last: a second run needs them to find the anonymous records.
  await storage.quickTixDeleteIdentityLinksForUser(userId);
  return { deletedLogEvents, deletedTickets };
}

async function listAllTickets(
  context: QuickTixServerContext,
  query: Omit<QuickTixTicketQuery, "after" | "limit">,
): Promise<QuickTixTicket[]> {
  const tickets: QuickTixTicket[] = [];
  let after: QuickTixTicketPosition | undefined;
  do {
    const page = await context.storage.quickTixListTickets({
      ...query,
      ...(after && { after }),
      limit: QUICKTIX_MAX_TICKET_PAGE_SIZE,
    });
    tickets.push(...page);
    after =
      page.length === QUICKTIX_MAX_TICKET_PAGE_SIZE ? page.at(-1) : undefined;
  } while (after);
  return tickets;
}

async function deleteReportedTickets(
  context: QuickTixServerContext,
  reporterScope: QuickTixIdentityScope,
): Promise<number> {
  const tickets = await listAllTickets(context, { reporterScope });
  for (const { ticketId } of tickets) {
    await context.storage.quickTixDeleteTicket(ticketId);
  }
  return tickets.length;
}

async function removeFromAffectedUsers(
  context: QuickTixServerContext,
  userId: string,
): Promise<void> {
  const tickets = await listAllTickets(context, { affectedUserId: userId });
  for (const ticket of tickets) {
    await removeAffectedUser(context, ticket, userId);
  }
}

/** Starts again when the error happens to someone else at the same moment. */
async function removeAffectedUser(
  { storage }: QuickTixServerContext,
  ticket: QuickTixTicket,
  userId: string,
): Promise<void> {
  const { ticketId } = ticket;
  let current: QuickTixTicket | null = ticket;
  for (
    let attempt = 0;
    current && attempt < QUICKTIX_MAX_TICKET_UPDATE_ATTEMPTS;
    attempt += 1
  ) {
    const { affectedUserIds } = current;
    const outcome = await storage.quickTixUpdateTicket({
      ticketId,
      expected: { affectedUserIds },
      changes: {
        affectedUserIds: affectedUserIds.filter((id) => id !== userId),
      },
      historyEntries: [],
    });
    if (outcome !== "stale") return;
    current = await storage.quickTixGetTicket(ticketId);
  }
  if (!current) return;
  throw new QuickTixError(
    "conflict",
    "A ticket keeps changing; run the deletion again",
  );
}
