import type { QuickTixStorageAdapter } from "../adapters/QuickTixStorageAdapter";
import type {
  QuickTixIdentityLink,
  QuickTixInternalErrorListener,
  QuickTixJsonObject,
  QuickTixLogEvent,
  QuickTixRedactHook,
  QuickTixRole,
  QuickTixTextRedactor,
  QuickTixTicket,
  QuickTixTicketAttachment,
  QuickTixTicketComment,
  QuickTixTicketDetails,
  QuickTixTicketHistoryEntry,
  QuickTixTicketStatus,
} from "../shared/quickTixTypes";

/** Who is making a call. QuickTix enforces access from these fields alone. */
export interface QuickTixCaller {
  userId: string | null;
  anonymousId: string | null;
  role: QuickTixRole;
}

export interface QuickTixResolvedCaller {
  userId: string;
  role: QuickTixRole;
}

export interface QuickTixTriggerConfig {
  /** Accept tickets submitted by users. Default `true`. */
  userSubmitted?: boolean;
  /** Open tickets from uncaught browser errors. Default `true`. */
  clientError?: boolean;
  /** Open tickets from `quickTixCaptureServerError`. Default `true`. */
  serverError?: boolean;
}

export interface QuickTixLookbackConfig {
  /** Most events copied onto a new ticket. Default 200. */
  maxEvents?: number;
  /** Oldest event copied onto a new ticket, in minutes. Default 30. */
  maxAgeMinutes?: number;
}

export interface QuickTixRetentionConfig {
  /** Days to keep log events, or `null` to keep them forever. Default 30. */
  logDays?: number | null;
}

export interface QuickTixServerConfig {
  storage: QuickTixStorageAdapter;
  /**
   * Identifies the caller from the host app's own session or token. Return
   * `null` for logged-out visitors. This is the only source of user IDs and
   * roles that QuickTix trusts.
   */
  resolveCaller: (
    request: Request,
  ) => Promise<QuickTixResolvedCaller | null> | QuickTixResolvedCaller | null;
  /**
   * Decides whether a request may proceed, before its body is read. Return
   * `false` to answer with status 429. Use it for rate limits. Do not read the
   * request's body here.
   */
  admitRequest?: (request: Request) => Promise<boolean> | boolean;
  /** Path the request handler is mounted at. Default `/api/quicktix`. */
  basePath?: string;
  triggers?: QuickTixTriggerConfig;
  lookback?: QuickTixLookbackConfig;
  retention?: QuickTixRetentionConfig;
  /** Runs on every log event, after the built-in redaction. */
  redact?: QuickTixRedactHook;
  /**
   * Runs on all free text of tickets, comments, attachments and errors, after
   * the built-in redaction. Never receives user IDs.
   */
  redactText?: QuickTixTextRedactor;
  /** Receives failures QuickTix contains. Default: `console.error`. */
  onInternalError?: QuickTixInternalErrorListener;
  /** Supplies the current time. Override it in tests. */
  clock?: () => Date;
}

export interface QuickTixServerEventMap {
  ticketCreated: { ticket: QuickTixTicket };
  /** A known error happened again and was added to its open ticket. */
  ticketRecurred: { ticket: QuickTixTicket };
  ticketUpdated: {
    ticket: QuickTixTicket;
    changes: QuickTixTicketHistoryEntry[];
  };
  ticketStatusChanged: {
    ticket: QuickTixTicket;
    previousStatus: QuickTixTicketStatus;
  };
  ticketCommentAdded: {
    ticket: QuickTixTicket;
    comment: QuickTixTicketComment;
  };
  ticketAttachmentAdded: {
    ticket: QuickTixTicket;
    attachment: QuickTixTicketAttachment;
  };
  identityLinked: { link: QuickTixIdentityLink };
}

export type QuickTixServerEventName = keyof QuickTixServerEventMap;

export type QuickTixServerEventListener<Name extends QuickTixServerEventName> =
  (payload: QuickTixServerEventMap[Name]) => Promise<void> | void;

export interface QuickTixServerErrorContext {
  userId?: string | null;
  anonymousId?: string | null;
  /** Extra detail stored on the ticket, such as the route or release. */
  environment?: QuickTixJsonObject;
}

export interface QuickTixUserDataExport {
  userId: string;
  anonymousIds: string[];
  logEvents: QuickTixLogEvent[];
  tickets: QuickTixTicketDetails[];
}

export interface QuickTixUserDataDeletion {
  deletedLogEvents: number;
  deletedTickets: number;
}
