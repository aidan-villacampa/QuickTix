import type {
  TixFixIdentityScope,
  TixFixTicketPosition,
} from "../adapters/TixFixStorageAdapter";
import {
  TIXFIX_DEFAULT_TICKET_PAGE_SIZE,
  TIXFIX_MAX_TICKET_PAGE_SIZE,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import {
  TIXFIX_TICKET_STATUSES,
  type TixFixTicketDetails,
  type TixFixTicketListFilter,
  type TixFixTicketPage,
} from "../shared/tixFixTypes";
import {
  tixFixIsStaff,
  tixFixRequireVisibleTicket,
  tixFixResolveCallerScope,
  tixFixResolveUserScope,
  tixFixToTicketView,
} from "./tixFixAccess";
import type { TixFixServerContext } from "./tixFixServerContext";
import type { TixFixCaller } from "./tixFixServerTypes";
import {
  tixFixRequireIdentifier,
  tixFixRequireOneOf,
  tixFixRequireTimestamp,
} from "./tixFixValidation";

const CURSOR_SEPARATOR = "_";

export async function tixFixReadTicketPage(
  context: TixFixServerContext,
  caller: TixFixCaller,
  filter: TixFixTicketListFilter,
): Promise<TixFixTicketPage> {
  const pageSize = requirePageSize(filter.pageSize);
  const reporterScope = await resolveReporterScope(context, caller, filter);
  const tickets = await context.storage.tixFixListTickets({
    ...validateFilter(filter),
    ...(reporterScope && { reporterScope }),
    // One extra row reveals whether another page exists.
    limit: pageSize + 1,
  });
  const page = tickets.slice(0, pageSize);
  const last = page.at(-1);
  const hasMore = tickets.length > pageSize;
  return {
    tickets: page.map((ticket) => tixFixToTicketView(caller, ticket)),
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  };
}

export async function tixFixReadTicketDetails(
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticketId: string,
): Promise<TixFixTicketDetails> {
  const { storage } = context;
  const ticket = await tixFixRequireVisibleTicket(context, caller, ticketId);
  const [comments, attachments] = await Promise.all([
    storage.tixFixListTicketComments(ticketId),
    storage.tixFixListTicketAttachments(ticketId),
  ]);
  if (!tixFixIsStaff(caller)) {
    return {
      ticket: tixFixToTicketView(caller, ticket),
      comments: comments.filter(({ visibility }) => visibility === "public"),
      attachments,
    };
  }
  const [history, trail] = await Promise.all([
    storage.tixFixListTicketHistoryEntries(ticketId),
    storage.tixFixListTicketTrailEvents(ticketId),
  ]);
  return { ticket, comments, attachments, history, trail };
}

function requirePageSize(
  pageSize: number = TIXFIX_DEFAULT_TICKET_PAGE_SIZE,
): number {
  const isValid =
    Number.isInteger(pageSize) &&
    pageSize >= 1 &&
    pageSize <= TIXFIX_MAX_TICKET_PAGE_SIZE;
  if (isValid) return pageSize;
  throw new TixFixError(
    "invalid_input",
    `pageSize must be between 1 and ${TIXFIX_MAX_TICKET_PAGE_SIZE}`,
  );
}

async function resolveReporterScope(
  context: TixFixServerContext,
  caller: TixFixCaller,
  { reporterUserId }: TixFixTicketListFilter,
): Promise<TixFixIdentityScope | null> {
  if (!tixFixIsStaff(caller)) return tixFixResolveCallerScope(context, caller);
  if (reporterUserId === undefined) return null;
  return tixFixResolveUserScope(
    context,
    tixFixRequireIdentifier(reporterUserId, "reporterUserId"),
  );
}

function validateFilter({
  statuses,
  assigneeId,
  tag,
  cursor,
}: TixFixTicketListFilter) {
  return {
    ...(statuses && {
      statuses: statuses.map((status) =>
        tixFixRequireOneOf(status, TIXFIX_TICKET_STATUSES, "status"),
      ),
    }),
    ...(assigneeId !== undefined && {
      assigneeId: tixFixRequireIdentifier(assigneeId, "assigneeId"),
    }),
    ...(tag !== undefined && { tag: tixFixRequireIdentifier(tag, "tag") }),
    ...(cursor !== undefined && { after: decodeCursor(cursor) }),
  };
}

function encodeCursor({ createdAt, ticketId }: TixFixTicketPosition): string {
  return createdAt + CURSOR_SEPARATOR + ticketId;
}

function decodeCursor(cursor: string): TixFixTicketPosition {
  const separatorIndex = cursor.indexOf(CURSOR_SEPARATOR);
  return {
    createdAt: tixFixRequireTimestamp(
      cursor.slice(0, Math.max(separatorIndex, 0)),
      "cursor",
    ),
    ticketId: tixFixRequireIdentifier(
      cursor.slice(separatorIndex + 1),
      "cursor",
    ),
  };
}
