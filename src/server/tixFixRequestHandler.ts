import {
  TIXFIX_ANONYMOUS_ID_HEADER,
  TIXFIX_HTTP_STATUS,
  TIXFIX_JSON_CONTENT_TYPE,
  TIXFIX_ROUTE_ATTACHMENTS,
  TIXFIX_ROUTE_COMMENTS,
  TIXFIX_ROUTE_ERROR_REPORTS,
  TIXFIX_ROUTE_IDENTITY,
  TIXFIX_ROUTE_LOG_EVENTS,
  TIXFIX_ROUTE_TICKETS,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import {
  TIXFIX_ROLES,
  type TixFixTicketListFilter,
  type TixFixTicketStatus,
} from "../shared/tixFixTypes";
import { tixFixToTicketView } from "./tixFixAccess";
import { tixFixReceiveClientError } from "./tixFixErrorReports";
import { tixFixStoreLogEvents } from "./tixFixLogService";
import { tixFixReadJsonBody } from "./tixFixRequestBody";
import type { TixFixServerContext } from "./tixFixServerContext";
import type { TixFixCaller } from "./tixFixServerTypes";
import { tixFixSubmitUserTicket } from "./tixFixTicketCreation";
import {
  tixFixReadTicketDetails,
  tixFixReadTicketPage,
} from "./tixFixTicketReads";
import {
  tixFixAppendAttachment,
  tixFixAppendComment,
  tixFixApplyTicketChanges,
} from "./tixFixTicketUpdates";
import { tixFixLinkCallerIdentity } from "./tixFixUserData";
import {
  tixFixRequireIdentifier,
  tixFixRequireOneOf,
} from "./tixFixValidation";

interface RouteInput {
  context: TixFixServerContext;
  caller: TixFixCaller;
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
const TICKET_PATH = [TIXFIX_ROUTE_TICKETS, TICKET_ID_SEGMENT] as const;

const ROUTES: readonly Route[] = [
  {
    method: "POST",
    path: [TIXFIX_ROUTE_LOG_EVENTS],
    successStatus: TIXFIX_HTTP_STATUS.accepted,
    handle: async ({ context, caller, body }) => ({
      accepted: await tixFixStoreLogEvents(
        context,
        caller,
        body["events"],
        body["sentAt"],
      ),
    }),
  },
  {
    method: "POST",
    path: [TIXFIX_ROUTE_ERROR_REPORTS],
    successStatus: TIXFIX_HTTP_STATUS.accepted,
    handle: ({ context, caller, body }) =>
      tixFixReceiveClientError(context, caller, body),
  },
  {
    method: "POST",
    path: [TIXFIX_ROUTE_IDENTITY],
    successStatus: TIXFIX_HTTP_STATUS.ok,
    handle: ({ context, caller, body }) =>
      tixFixLinkCallerIdentity(context, caller, body["userId"]),
  },
  {
    method: "GET",
    path: [TIXFIX_ROUTE_TICKETS],
    successStatus: TIXFIX_HTTP_STATUS.ok,
    handle: ({ context, caller, url }) =>
      tixFixReadTicketPage(context, caller, parseListFilter(url)),
  },
  {
    method: "POST",
    path: [TIXFIX_ROUTE_TICKETS],
    successStatus: TIXFIX_HTTP_STATUS.created,
    handle: async ({ context, caller, body }) =>
      tixFixToTicketView(
        caller,
        await tixFixSubmitUserTicket(context, caller, body),
      ),
  },
  {
    method: "GET",
    path: TICKET_PATH,
    successStatus: TIXFIX_HTTP_STATUS.ok,
    handle: ({ context, caller, ticketId }) =>
      tixFixReadTicketDetails(context, caller, ticketId),
  },
  {
    method: "PATCH",
    path: TICKET_PATH,
    successStatus: TIXFIX_HTTP_STATUS.ok,
    handle: ({ context, caller, ticketId, body }) =>
      tixFixApplyTicketChanges(context, caller, ticketId, body),
  },
  {
    method: "POST",
    path: [...TICKET_PATH, TIXFIX_ROUTE_COMMENTS],
    successStatus: TIXFIX_HTTP_STATUS.created,
    handle: ({ context, caller, ticketId, body }) =>
      tixFixAppendComment(context, caller, ticketId, body),
  },
  {
    method: "POST",
    path: [...TICKET_PATH, TIXFIX_ROUTE_ATTACHMENTS],
    successStatus: TIXFIX_HTTP_STATUS.created,
    handle: ({ context, caller, ticketId, body }) =>
      tixFixAppendAttachment(context, caller, ticketId, body),
  },
];

/** Answers every TixFix route. Failures become JSON responses, never rejections. */
export async function tixFixRespondToRequest(
  context: TixFixServerContext,
  request: Request,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const segments = readRouteSegments(context.basePath, url.pathname);
    const route = findRoute(request.method, segments);
    const body =
      route.method === "GET" ? {} : await tixFixReadJsonBody(request);
    const caller = await identifyCaller(context, request, body);
    const ticketId = segments[TICKET_PATH.indexOf(TICKET_ID_SEGMENT)] ?? "";
    const result = await route.handle({ context, caller, url, body, ticketId });
    return tixFixJsonResponse(route.successStatus, result);
  } catch (error) {
    return tixFixErrorResponse(context, error);
  }
}

export function tixFixJsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": TIXFIX_JSON_CONTENT_TYPE,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** Reports server faults internally and hides their detail from the caller. */
export function tixFixErrorResponse(
  context: TixFixServerContext,
  error: unknown,
): Response {
  const isCallerFault =
    error instanceof TixFixError &&
    error.httpStatus < TIXFIX_HTTP_STATUS.internalError;
  if (isCallerFault) {
    const { code, message, httpStatus } = error;
    return tixFixJsonResponse(httpStatus, { error: { code, message } });
  }
  context.reportInternalError(error);
  return tixFixJsonResponse(TIXFIX_HTTP_STATUS.internalError, {
    error: {
      code: error instanceof TixFixError ? error.code : "internal_error",
      message: "TixFix could not complete the request",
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
  throw new TixFixError(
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

function routeNotFound(): TixFixError {
  return new TixFixError("not_found", "Unknown TixFix route");
}

async function identifyCaller(
  context: TixFixServerContext,
  request: Request,
  body: Record<string, unknown>,
): Promise<TixFixCaller> {
  const resolved = await context.resolveCaller(request);
  // Page-unload beacons cannot set headers, so they carry the ID in the body.
  const anonymousId =
    request.headers.get(TIXFIX_ANONYMOUS_ID_HEADER) ??
    body["anonymousId"] ??
    null;
  return {
    userId: resolved
      ? tixFixRequireIdentifier(resolved.userId, "resolveCaller userId")
      : null,
    role: resolved
      ? tixFixRequireOneOf(resolved.role, TIXFIX_ROLES, "resolveCaller role")
      : "user",
    anonymousId:
      anonymousId === null
        ? null
        : tixFixRequireIdentifier(anonymousId, "anonymousId"),
  };
}

function parseListFilter({ searchParams }: URL): TixFixTicketListFilter {
  const filter: TixFixTicketListFilter = {};
  const pageSize = searchParams.get("pageSize");
  if (searchParams.has("status")) {
    // Checked against the allowed statuses by tixFixReadTicketPage.
    filter.statuses = searchParams.getAll("status") as TixFixTicketStatus[];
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
