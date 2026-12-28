import type {
  TixFixAddAttachmentInput,
  TixFixAddCommentInput,
  TixFixErrorReportResult,
  TixFixIdentityLink,
  TixFixLogEventInput,
  TixFixSubmitTicketInput,
  TixFixTicket,
  TixFixTicketAttachment,
  TixFixTicketChanges,
  TixFixTicketComment,
  TixFixTicketDetails,
  TixFixTicketListFilter,
  TixFixTicketPage,
  TixFixTicketUserView,
} from "../shared/tixFixTypes";
import { tixFixReceiveServerError } from "./tixFixErrorReports";
import {
  tixFixDeleteExpiredLogEvents,
  tixFixStoreLogEvents,
} from "./tixFixLogService";
import { tixFixRespondToRequest } from "./tixFixRequestHandler";
import {
  createTixFixServerContext,
  type TixFixServerContext,
} from "./tixFixServerContext";
import type {
  TixFixCaller,
  TixFixServerConfig,
  TixFixServerErrorContext,
  TixFixServerEventListener,
  TixFixServerEventName,
  TixFixUserDataDeletion,
  TixFixUserDataExport,
} from "./tixFixServerTypes";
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
import {
  tixFixCollectUserData,
  tixFixEraseUserData,
  tixFixLinkCallerIdentity,
} from "./tixFixUserData";

export interface TixFixServer {
  /** Handles one Web-standard request. Mount it at `basePath` and below. */
  tixFixHandleRequest(request: Request): Promise<Response>;
  /** Subscribes to a ticket event. Returns a function that unsubscribes. */
  tixFixOn<Name extends TixFixServerEventName>(
    eventName: Name,
    listener: TixFixServerEventListener<Name>,
  ): () => void;

  /** Stores events under the caller's identity and returns how many were kept. */
  tixFixRecordLogEvents(
    caller: TixFixCaller,
    events: TixFixLogEventInput[],
  ): Promise<number>;
  /** Logs a server error and opens or updates its ticket. Never rejects. */
  tixFixCaptureServerError(
    error: unknown,
    errorContext?: TixFixServerErrorContext,
  ): Promise<TixFixErrorReportResult>;

  tixFixCreateTicket(
    caller: TixFixCaller,
    input: TixFixSubmitTicketInput,
  ): Promise<TixFixTicket>;
  tixFixGetTicket(
    caller: TixFixCaller,
    ticketId: string,
  ): Promise<TixFixTicketDetails>;
  tixFixListTickets(
    caller: TixFixCaller,
    filter?: TixFixTicketListFilter,
  ): Promise<TixFixTicketPage>;
  tixFixUpdateTicket(
    caller: TixFixCaller,
    ticketId: string,
    changes: TixFixTicketChanges,
  ): Promise<TixFixTicket | TixFixTicketUserView>;
  tixFixAddComment(
    caller: TixFixCaller,
    ticketId: string,
    input: TixFixAddCommentInput,
  ): Promise<TixFixTicketComment>;
  tixFixAddAttachment(
    caller: TixFixCaller,
    ticketId: string,
    input: TixFixAddAttachmentInput,
  ): Promise<TixFixTicketAttachment>;

  /** Links the caller's anonymous ID to their user ID. */
  tixFixLinkIdentity(caller: TixFixCaller): Promise<TixFixIdentityLink>;
  /** Deletes logs past their retention. Run it on a schedule, such as daily. */
  tixFixPurgeExpiredLogs(): Promise<number>;
  tixFixExportUserData(userId: string): Promise<TixFixUserDataExport>;
  /** Permanently deletes a user's logs and the tickets they reported. */
  tixFixDeleteUserData(userId: string): Promise<TixFixUserDataDeletion>;
}

/** Creates the server core. Create one instance and reuse it. */
export function createTixFixServer(config: TixFixServerConfig): TixFixServer {
  const context = createTixFixServerContext(config);
  return {
    tixFixHandleRequest: (request) => tixFixRespondToRequest(context, request),
    tixFixOn: (eventName, listener) =>
      context.hooks.subscribe(eventName, listener),
    tixFixRecordLogEvents: (caller, events) =>
      tixFixStoreLogEvents(context, caller, events),
    tixFixCaptureServerError: (error, errorContext = {}) =>
      tixFixReceiveServerError(context, error, errorContext),
    ...createTicketMethods(context),
    tixFixLinkIdentity: (caller) => tixFixLinkCallerIdentity(context, caller),
    tixFixPurgeExpiredLogs: () => tixFixDeleteExpiredLogEvents(context),
    tixFixExportUserData: (userId) => tixFixCollectUserData(context, userId),
    tixFixDeleteUserData: (userId) => tixFixEraseUserData(context, userId),
  };
}

function createTicketMethods(
  context: TixFixServerContext,
): Pick<
  TixFixServer,
  | "tixFixCreateTicket"
  | "tixFixGetTicket"
  | "tixFixListTickets"
  | "tixFixUpdateTicket"
  | "tixFixAddComment"
  | "tixFixAddAttachment"
> {
  return {
    tixFixCreateTicket: (caller, input) =>
      tixFixSubmitUserTicket(context, caller, input),
    tixFixGetTicket: (caller, ticketId) =>
      tixFixReadTicketDetails(context, caller, ticketId),
    tixFixListTickets: (caller, filter = {}) =>
      tixFixReadTicketPage(context, caller, filter),
    tixFixUpdateTicket: (caller, ticketId, changes) =>
      tixFixApplyTicketChanges(context, caller, ticketId, changes),
    tixFixAddComment: (caller, ticketId, input) =>
      tixFixAppendComment(context, caller, ticketId, input),
    tixFixAddAttachment: (caller, ticketId, input) =>
      tixFixAppendAttachment(context, caller, ticketId, input),
  };
}
