import type { TixFixStorageAdapter } from "../adapters/TixFixStorageAdapter";
import type {
  TixFixIdentityLink,
  TixFixInternalErrorListener,
  TixFixJsonObject,
  TixFixLogEvent,
  TixFixRedactHook,
  TixFixRole,
  TixFixTicket,
  TixFixTicketAttachment,
  TixFixTicketComment,
  TixFixTicketDetails,
  TixFixTicketHistoryEntry,
  TixFixTicketStatus,
} from "../shared/tixFixTypes";

/** Who is making a call. TixFix enforces access from these fields alone. */
export interface TixFixCaller {
  userId: string | null;
  anonymousId: string | null;
  role: TixFixRole;
}

export interface TixFixResolvedCaller {
  userId: string;
  role: TixFixRole;
}

export interface TixFixTriggerConfig {
  /** Accept tickets submitted by users. Default `true`. */
  userSubmitted?: boolean;
  /** Open tickets from uncaught browser errors. Default `true`. */
  clientError?: boolean;
  /** Open tickets from `tixFixCaptureServerError`. Default `true`. */
  serverError?: boolean;
}

export interface TixFixLookbackConfig {
  /** Most events copied onto a new ticket. Default 200. */
  maxEvents?: number;
  /** Oldest event copied onto a new ticket, in minutes. Default 30. */
  maxAgeMinutes?: number;
}

export interface TixFixRetentionConfig {
  /** Days to keep log events, or `null` to keep them forever. Default 30. */
  logDays?: number | null;
}

export interface TixFixServerConfig {
  storage: TixFixStorageAdapter;
  /**
   * Identifies the caller from the host app's own session or token. Return
   * `null` for logged-out visitors. This is the only source of user IDs and
   * roles that TixFix trusts.
   */
  resolveCaller: (
    request: Request,
  ) => Promise<TixFixResolvedCaller | null> | TixFixResolvedCaller | null;
  /** Path the request handler is mounted at. Default `/api/tixfix`. */
  basePath?: string;
  triggers?: TixFixTriggerConfig;
  lookback?: TixFixLookbackConfig;
  retention?: TixFixRetentionConfig;
  /** Runs on every log event, after the built-in redaction. */
  redact?: TixFixRedactHook;
  /** Receives failures TixFix contains. Default: `console.error`. */
  onInternalError?: TixFixInternalErrorListener;
  /** Supplies the current time. Override it in tests. */
  clock?: () => Date;
}

export interface TixFixServerEventMap {
  ticketCreated: { ticket: TixFixTicket };
  /** A known error happened again and was added to its open ticket. */
  ticketRecurred: { ticket: TixFixTicket };
  ticketUpdated: { ticket: TixFixTicket; changes: TixFixTicketHistoryEntry[] };
  ticketStatusChanged: {
    ticket: TixFixTicket;
    previousStatus: TixFixTicketStatus;
  };
  ticketCommentAdded: { ticket: TixFixTicket; comment: TixFixTicketComment };
  ticketAttachmentAdded: {
    ticket: TixFixTicket;
    attachment: TixFixTicketAttachment;
  };
  identityLinked: { link: TixFixIdentityLink };
}

export type TixFixServerEventName = keyof TixFixServerEventMap;

export type TixFixServerEventListener<Name extends TixFixServerEventName> = (
  payload: TixFixServerEventMap[Name],
) => Promise<void> | void;

export interface TixFixServerErrorContext {
  userId?: string | null;
  anonymousId?: string | null;
  /** Extra detail stored on the ticket, such as the route or release. */
  environment?: TixFixJsonObject;
}

export interface TixFixUserDataExport {
  userId: string;
  anonymousIds: string[];
  logEvents: TixFixLogEvent[];
  tickets: TixFixTicketDetails[];
}

export interface TixFixUserDataDeletion {
  deletedLogEvents: number;
  deletedTickets: number;
}
