import {
  QUICKTIX_ANONYMOUS_ID_HEADER,
  QUICKTIX_HTTP_STATUS,
  QUICKTIX_JSON_CONTENT_TYPE,
  QUICKTIX_ROUTE_ATTACHMENTS,
  QUICKTIX_ROUTE_COMMENTS,
  QUICKTIX_ROUTE_ERROR_REPORTS,
  QUICKTIX_ROUTE_IDENTITY,
  QUICKTIX_ROUTE_LOG_EVENTS,
  QUICKTIX_ROUTE_TICKETS,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import {
  QUICKTIX_ROLES,
  type QuickTixTicketListFilter,
  type QuickTixTicketStatus,
} from "../shared/quickTixTypes";
import { quickTixToTicketView } from "./quickTixAccess";
import { quickTixReceiveClientError } from "./quickTixErrorReports";
import { quickTixStoreLogEvents } from "./quickTixLogService";
import { quickTixReadJsonBody } from "./quickTixRequestBody";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type { QuickTixCaller } from "./quickTixServerTypes";
import { quickTixSubmitUserTicket } from "./quickTixTicketCreation";
import {
  quickTixReadTicketDetails,
  quickTixReadTicketPage,
} from "./quickTixTicketReads";
import {
  quickTixAppendAttachment,
  quickTixAppendComment,
  quickTixApplyTicketChanges,
} from "./quickTixTicketUpdates";
import { quickTixLinkCallerIdentity } from "./quickTixUserData";
import {
  quickTixRequireIdentifier,
  quickTixRequireOneOf,
} from "./quickTixValidation";

interface RouteInput {
  context: QuickTixServerContext;
  caller: QuickTixCaller;
  url: URL;
  body: Record<string, unknown>;
  ticketId: string;
}

interface Route {
  method: "GET" | "POST" | "PATCH";
  path: readonly string[];
  successStatus: number;
  handle: (input: RouteInput) => Promise<unknown>;
}

const TICKET_ID_SEGMENT = ":ticketId";
const TICKET_PATH = [QUICKTIX_ROUTE_TICKETS, TICKET_ID_SEGMENT] as const;

const ROUTES: readonly Route[] = [
  {
    method: "POST",
    path: [QUICKTIX_ROUTE_LOG_EVENTS],
    successStatus: QUICKTIX_HTTP_STATUS.accepted,
    handle: async ({ context, caller, body }) => ({
      accepted: await quickTixStoreLogEvents(
        context,
        caller,
        body["events"],
        body["sentAt"],
      ),
    }),
  },
  {
    method: "POST",
    path: [QUICKTIX_ROUTE_ERROR_REPORTS],
    successStatus: QUICKTIX_HTTP_STATUS.accepted,
    handle: ({ context, caller, body }) =>
      quickTixReceiveClientError(context, caller, body),
  },
  {
    method: "POST",
    path: [QUICKTIX_ROUTE_IDENTITY],
    successStatus: QUICKTIX_HTTP_STATUS.ok,
    handle: ({ context, caller, body }) =>
      quickTixLinkCallerIdentity(context, caller, body["userId"]),
  },
  {
    method: "GET",
    path: [QUICKTIX_ROUTE_TICKETS],
    successStatus: QUICKTIX_HTTP_STATUS.ok,
    handle: ({ context, caller, url }) =>
      quickTixReadTicketPage(context, caller, parseListFilter(url)),
  },
  {
    method: "POST",
    path: [QUICKTIX_ROUTE_TICKETS],
    successStatus: QUICKTIX_HTTP_STATUS.created,
    handle: async ({ context, caller, body }) =>
      quickTixToTicketView(
        caller,
        await quickTixSubmitUserTicket(context, caller, body),
      ),
  },
  {
    method: "GET",
    path: TICKET_PATH,
    successStatus: QUICKTIX_HTTP_STATUS.ok,
    handle: ({ context, caller, ticketId }) =>
      quickTixReadTicketDetails(context, caller, ticketId),
  },
  {
    method: "PATCH",
    path: TICKET_PATH,
    successStatus: QUICKTIX_HTTP_STATUS.ok,
    handle: ({ context, caller, ticketId, body }) =>
      quickTixApplyTicketChanges(context, caller, ticketId, body),
  },
  {
    method: "POST",
    path: [...TICKET_PATH, QUICKTIX_ROUTE_COMMENTS],
    successStatus: QUICKTIX_HTTP_STATUS.created,
    handle: ({ context, caller, ticketId, body }) =>
      quickTixAppendComment(context, caller, ticketId, body),
  },
  {
    method: "POST",
    path: [...TICKET_PATH, QUICKTIX_ROUTE_ATTACHMENTS],
    successStatus: QUICKTIX_HTTP_STATUS.created,
    handle: ({ context, caller, ticketId, body }) =>
      quickTixAppendAttachment(context, caller, ticketId, body),
  },
];

/** Answers every QuickTix route. Failures become JSON responses, never rejections. */
export async function quickTixRespondToRequest(
  context: QuickTixServerContext,
  request: Request,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const segments = readRouteSegments(context.basePath, url.pathname);
    const route = findRoute(request.method, segments);
    await assertAdmitted(context, request);
    const body =
      route.method === "GET" ? {} : await quickTixReadJsonBody(request);
    const caller = await identifyCaller(context, request, body);
    assertExpectedUser(caller, body["expectedUserId"]);
    const ticketId = segments[TICKET_PATH.indexOf(TICKET_ID_SEGMENT)] ?? "";
    const result = await route.handle({ context, caller, url, body, ticketId });
    return quickTixJsonResponse(route.successStatus, result);
  } catch (error) {
    return quickTixErrorResponse(context, error);
  }
}

async function assertAdmitted(
  context: QuickTixServerContext,
  request: Request,
): Promise<void> {
  if (await context.admitRequest(request)) return;
  throw new QuickTixError("rate_limited", "Too many requests; try again later");
}

export function quickTixJsonResponse(
  status: number,
  payload: unknown,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": QUICKTIX_JSON_CONTENT_TYPE,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** Reports server faults internally and hides their detail from the caller. */
export function quickTixErrorResponse(
  context: QuickTixServerContext,
  error: unknown,
): Response {
  const isCallerFault =
    error instanceof QuickTixError &&
    error.httpStatus < QUICKTIX_HTTP_STATUS.internalError;
  if (isCallerFault) {
    const { code, message, httpStatus } = error;
    return quickTixJsonResponse(httpStatus, { error: { code, message } });
  }
  context.reportInternalError(error);
  return quickTixJsonResponse(QUICKTIX_HTTP_STATUS.internalError, {
    error: {
      code: error instanceof QuickTixError ? error.code : "internal_error",
      message: "QuickTix could not complete the request",
    },
  });
}

function readRouteSegments(basePath: string, pathname: string): string[] {
  if (!pathname.startsWith(`${basePath}/`)) throw routeNotFound();
  return pathname.slice(basePath.length).split("/").filter(Boolean);
}

function findRoute(method: string, segments: string[]): Route {
  const candidates = ROUTES.filter((route) => matchesPath(route, segments));
  if (candidates.length === 0) throw routeNotFound();
  const route = candidates.find((candidate) => candidate.method === method);
  if (route) return route;
  throw new QuickTixError(
    "method_not_allowed",
    `${method} is not supported here`,
  );
}

function matchesPath({ path }: Route, segments: string[]): boolean {
  return (
    path.length === segments.length &&
    path.every(
      (expected, index) =>
        expected === TICKET_ID_SEGMENT || expected === segments[index],
    )
  );
}

function routeNotFound(): QuickTixError {
  return new QuickTixError("not_found", "Unknown QuickTix route");
}

async function identifyCaller(
  context: QuickTixServerContext,
  request: Request,
  body: Record<string, unknown>,
): Promise<QuickTixCaller> {
  const resolved = await context.resolveCaller(request);
  // Page-unload beacons cannot set headers, so they carry the ID in the body.
  const anonymousId =
    request.headers.get(QUICKTIX_ANONYMOUS_ID_HEADER) ??
    body["anonymousId"] ??
    null;
  return {
    userId: resolved
      ? quickTixRequireIdentifier(resolved.userId, "resolveCaller userId")
      : null,
    role: resolved
      ? quickTixRequireOneOf(
          resolved.role,
          QUICKTIX_ROLES,
          "resolveCaller role",
        )
      : "user",
    anonymousId:
      anonymousId === null
        ? null
        : quickTixRequireIdentifier(anonymousId, "anonymousId"),
  };
}

/**
 * Refuses activity that one user left behind and that would now be stored
 * under the next user's session. Older clients do not name a user.
 */
function assertExpectedUser(
  { userId }: QuickTixCaller,
  expectedUserId: unknown,
): void {
  if (userId === null || typeof expectedUserId !== "string") return;
  if (expectedUserId === userId) return;
  throw new QuickTixError(
    "conflict",
    "The request belongs to another user than the one logged in",
  );
}

function parseListFilter({ searchParams }: URL): QuickTixTicketListFilter {
  const filter: QuickTixTicketListFilter = {};
  const pageSize = searchParams.get("pageSize");
  if (searchParams.has("status")) {
    // Checked against the allowed statuses by quickTixReadTicketPage.
    filter.statuses = searchParams.getAll("status") as QuickTixTicketStatus[];
  }
  if (pageSize !== null) filter.pageSize = Number(pageSize);
  for (const field of [
    "reporterUserId",
    "assigneeId",
    "tag",
    "cursor",
  ] as const) {
    const value = searchParams.get(field);
    if (value !== null) filter[field] = value;
  }
  return filter;
}
