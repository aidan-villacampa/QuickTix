import type {
  QuickTixAddAttachmentInput,
  QuickTixAddCommentInput,
  QuickTixErrorReportResult,
  QuickTixIdentityLink,
  QuickTixLogEventInput,
  QuickTixSubmitTicketInput,
  QuickTixTicket,
  QuickTixTicketAttachment,
  QuickTixTicketChanges,
  QuickTixTicketComment,
  QuickTixTicketDetails,
  QuickTixTicketListFilter,
  QuickTixTicketPage,
  QuickTixTicketUserView,
} from "../shared/quickTixTypes";
import { quickTixReceiveServerError } from "./quickTixErrorReports";
import {
  quickTixDeleteExpiredLogEvents,
  quickTixStoreLogEvents,
} from "./quickTixLogService";
import { quickTixRespondToRequest } from "./quickTixRequestHandler";
import {
  createQuickTixServerContext,
  type QuickTixServerContext,
} from "./quickTixServerContext";
import type {
  QuickTixCaller,
  QuickTixServerConfig,
  QuickTixServerErrorContext,
  QuickTixServerEventListener,
  QuickTixServerEventName,
  QuickTixUserDataDeletion,
  QuickTixUserDataExport,
} from "./quickTixServerTypes";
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
import {
  quickTixCollectUserData,
  quickTixEraseUserData,
  quickTixLinkCallerIdentity,
} from "./quickTixUserData";

export interface QuickTixServer {
  /** Handles one Web-standard request. Mount it at `basePath` and below. */
  quickTixHandleRequest(request: Request): Promise<Response>;
  /** Subscribes to a ticket event. Returns a function that unsubscribes. */
  quickTixOn<Name extends QuickTixServerEventName>(
    eventName: Name,
    listener: QuickTixServerEventListener<Name>,
  ): () => void;

  /** Stores events under the caller's identity and returns how many were kept. */
  quickTixRecordLogEvents(
    caller: QuickTixCaller,
    events: QuickTixLogEventInput[],
  ): Promise<number>;
  /** Logs a server error and opens or updates its ticket. Never rejects. */
  quickTixCaptureServerError(
    error: unknown,
    errorContext?: QuickTixServerErrorContext,
  ): Promise<QuickTixErrorReportResult>;

  quickTixCreateTicket(
    caller: QuickTixCaller,
    input: QuickTixSubmitTicketInput,
  ): Promise<QuickTixTicket>;
  quickTixGetTicket(
    caller: QuickTixCaller,
    ticketId: string,
  ): Promise<QuickTixTicketDetails>;
  quickTixListTickets(
    caller: QuickTixCaller,
    filter?: QuickTixTicketListFilter,
  ): Promise<QuickTixTicketPage>;
  quickTixUpdateTicket(
    caller: QuickTixCaller,
    ticketId: string,
    changes: QuickTixTicketChanges,
  ): Promise<QuickTixTicket | QuickTixTicketUserView>;
  quickTixAddComment(
    caller: QuickTixCaller,
    ticketId: string,
    input: QuickTixAddCommentInput,
  ): Promise<QuickTixTicketComment>;
  quickTixAddAttachment(
    caller: QuickTixCaller,
    ticketId: string,
    input: QuickTixAddAttachmentInput,
  ): Promise<QuickTixTicketAttachment>;

  /** Links the caller's anonymous ID to their user ID. */
  quickTixLinkIdentity(caller: QuickTixCaller): Promise<QuickTixIdentityLink>;
  /** Deletes logs past their retention. Run it on a schedule, such as daily. */
  quickTixPurgeExpiredLogs(): Promise<number>;
  quickTixExportUserData(userId: string): Promise<QuickTixUserDataExport>;
  /** Permanently deletes a user's logs and the tickets they reported. */
  quickTixDeleteUserData(userId: string): Promise<QuickTixUserDataDeletion>;
}

/** Creates the server core. Create one instance and reuse it. */
export function createQuickTixServer(
  config: QuickTixServerConfig,
): QuickTixServer {
  const context = createQuickTixServerContext(config);
  return {
    quickTixHandleRequest: (request) =>
      quickTixRespondToRequest(context, request),
    quickTixOn: (eventName, listener) =>
      context.hooks.subscribe(eventName, listener),
    quickTixRecordLogEvents: (caller, events) =>
      quickTixStoreLogEvents(context, caller, events),
    quickTixCaptureServerError: (error, errorContext = {}) =>
      quickTixReceiveServerError(context, error, errorContext),
    ...createTicketMethods(context),
    quickTixLinkIdentity: (caller) =>
      quickTixLinkCallerIdentity(context, caller),
    quickTixPurgeExpiredLogs: () => quickTixDeleteExpiredLogEvents(context),
    quickTixExportUserData: (userId) =>
      quickTixCollectUserData(context, userId),
    quickTixDeleteUserData: (userId) => quickTixEraseUserData(context, userId),
  };
}

function createTicketMethods(
  context: QuickTixServerContext,
): Pick<
  QuickTixServer,
  | "quickTixCreateTicket"
  | "quickTixGetTicket"
  | "quickTixListTickets"
  | "quickTixUpdateTicket"
  | "quickTixAddComment"
  | "quickTixAddAttachment"
> {
  return {
    quickTixCreateTicket: (caller, input) =>
      quickTixSubmitUserTicket(context, caller, input),
    quickTixGetTicket: (caller, ticketId) =>
      quickTixReadTicketDetails(context, caller, ticketId),
    quickTixListTickets: (caller, filter = {}) =>
      quickTixReadTicketPage(context, caller, filter),
    quickTixUpdateTicket: (caller, ticketId, changes) =>
      quickTixApplyTicketChanges(context, caller, ticketId, changes),
    quickTixAddComment: (caller, ticketId, input) =>
      quickTixAppendComment(context, caller, ticketId, input),
    quickTixAddAttachment: (caller, ticketId, input) =>
      quickTixAppendAttachment(context, caller, ticketId, input),
  };
}
