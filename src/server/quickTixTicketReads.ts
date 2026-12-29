import type {
  QuickTixIdentityScope,
  QuickTixTicketPosition,
} from "../adapters/QuickTixStorageAdapter";
import {
  QUICKTIX_DEFAULT_TICKET_PAGE_SIZE,
  QUICKTIX_MAX_TICKET_PAGE_SIZE,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import {
  QUICKTIX_TICKET_STATUSES,
  type QuickTixTicketDetails,
  type QuickTixTicketListFilter,
  type QuickTixTicketPage,
} from "../shared/quickTixTypes";
import {
  quickTixIsStaff,
  quickTixRequireVisibleTicket,
  quickTixResolveReadableScope,
  quickTixResolveUserScope,
  quickTixToTicketView,
} from "./quickTixAccess";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type { QuickTixCaller } from "./quickTixServerTypes";
import {
  quickTixRequireIdentifier,
  quickTixRequireOneOf,
  quickTixRequireTimestamp,
} from "./quickTixValidation";

const CURSOR_SEPARATOR = "_";

export async function quickTixReadTicketPage(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  filter: QuickTixTicketListFilter,
): Promise<QuickTixTicketPage> {
  const pageSize = requirePageSize(filter.pageSize);
  const reporterScope = await resolveReporterScope(context, caller, filter);
  const tickets = await context.storage.quickTixListTickets({
    ...validateFilter(filter),
    ...(reporterScope && { reporterScope }),
    // One extra row reveals whether another page exists.
    limit: pageSize + 1,
  });
  const page = tickets.slice(0, pageSize);
  const last = page.at(-1);
  const hasMore = tickets.length > pageSize;
  return {
    tickets: page.map((ticket) => quickTixToTicketView(caller, ticket)),
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  };
}

export async function quickTixReadTicketDetails(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
): Promise<QuickTixTicketDetails> {
  const { storage } = context;
  const ticket = await quickTixRequireVisibleTicket(context, caller, ticketId);
  const [comments, attachments] = await Promise.all([
    storage.quickTixListTicketComments(ticketId),
    storage.quickTixListTicketAttachments(ticketId),
  ]);
  if (!quickTixIsStaff(caller)) {
    return {
      ticket: quickTixToTicketView(caller, ticket),
      comments: comments.filter(({ visibility }) => visibility === "public"),
      attachments,
    };
  }
  const [history, trail] = await Promise.all([
    storage.quickTixListTicketHistoryEntries(ticketId),
    storage.quickTixListTicketTrailEvents(ticketId),
  ]);
  return { ticket, comments, attachments, history, trail };
}

function requirePageSize(
  pageSize: number = QUICKTIX_DEFAULT_TICKET_PAGE_SIZE,
): number {
  const isValid =
    Number.isInteger(pageSize) &&
    pageSize >= 1 &&
    pageSize <= QUICKTIX_MAX_TICKET_PAGE_SIZE;
  if (isValid) return pageSize;
  throw new QuickTixError(
    "invalid_input",
    `pageSize must be between 1 and ${QUICKTIX_MAX_TICKET_PAGE_SIZE}`,
  );
}

async function resolveReporterScope(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  { reporterUserId }: QuickTixTicketListFilter,
): Promise<QuickTixIdentityScope | null> {
  if (!quickTixIsStaff(caller))
    return quickTixResolveReadableScope(context, caller);
  if (reporterUserId === undefined) return null;
  return quickTixResolveUserScope(
    context,
    quickTixRequireIdentifier(reporterUserId, "reporterUserId"),
  );
}

function validateFilter({
  statuses,
  assigneeId,
  tag,
  cursor,
}: QuickTixTicketListFilter) {
  return {
    ...(statuses && {
      statuses: statuses.map((status) =>
        quickTixRequireOneOf(status, QUICKTIX_TICKET_STATUSES, "status"),
      ),
    }),
    ...(assigneeId !== undefined && {
      assigneeId: quickTixRequireIdentifier(assigneeId, "assigneeId"),
    }),
    ...(tag !== undefined && { tag: quickTixRequireIdentifier(tag, "tag") }),
    ...(cursor !== undefined && { after: decodeCursor(cursor) }),
  };
}

function encodeCursor({ createdAt, ticketId }: QuickTixTicketPosition): string {
  return createdAt + CURSOR_SEPARATOR + ticketId;
}

function decodeCursor(cursor: string): QuickTixTicketPosition {
  const separatorIndex = cursor.indexOf(CURSOR_SEPARATOR);
  return {
    createdAt: quickTixRequireTimestamp(
      cursor.slice(0, Math.max(separatorIndex, 0)),
      "cursor",
    ),
    ticketId: quickTixRequireIdentifier(
      cursor.slice(separatorIndex + 1),
      "cursor",
    ),
  };
}
