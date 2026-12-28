import type {
  QuickTixAddAttachmentInput,
  QuickTixAddCommentInput,
  QuickTixErrorReportResult,
  QuickTixInternalErrorListener,
  QuickTixJsonObject,
  QuickTixRedactHook,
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

/** Every source is on by default. Set one to `false` to switch it off. */
export interface QuickTixCaptureConfig {
  /** Uncaught errors and unhandled promise rejections. */
  errors?: boolean;
  /** Requests that fail or answer with status 400 and above. */
  network?: boolean;
  /** Page and route changes. */
  navigation?: boolean;
  /** Clicks, field changes and form submissions. Never records field values. */
  interactions?: boolean;
  /** `console.warn` and `console.error`. */
  console?: boolean;
  /** One event describing the browser and device. */
  environment?: boolean;
}

export interface QuickTixTransportRequest {
  method: "GET" | "POST" | "PATCH";
  /** Path below the endpoint, starting with a slash and including any query. */
  path: string;
  headers: Record<string, string>;
  body: QuickTixJsonObject | null;
  /** The page is going away, so the request has to outlive it. */
  isPageClosing: boolean;
}

export interface QuickTixTransportResponse {
  status: number;
  /** The parsed JSON response, or `null` when there is none. */
  body: unknown;
}

/** Reject to signal a network failure. Events are then kept and retried. */
export type QuickTixTransport = (
  request: QuickTixTransportRequest,
) => Promise<QuickTixTransportResponse>;

export interface QuickTixClientConfig {
  /** URL the server handler is mounted at. Default `/api/quicktix`. */
  endpoint?: string;
  capture?: QuickTixCaptureConfig;
  /** Report uncaught errors as tickets. Default `true`. */
  autoTicketOnError?: boolean;
  /** Runs on every event, after the built-in redaction. */
  redact?: QuickTixRedactHook;
  /** Extra detail for every ticket, such as the app version. */
  environment?: QuickTixJsonObject;
  /** Extra request headers, such as an authorization token. */
  getHeaders?: () => Promise<Record<string, string>> | Record<string, string>;
  /** Replaces the built-in `fetch` transport. */
  transport?: QuickTixTransport;
  /** Delay before captured events are sent. Default 5000. */
  flushIntervalMilliseconds?: number;
  /** Unsent events kept while offline. The oldest are dropped. Default 500. */
  maxBufferedEvents?: number;
  /** Receives failures QuickTix contains. Default: `console.warn`. */
  onInternalError?: QuickTixInternalErrorListener;
}

export interface QuickTixClient {
  /**
   * Links this browser's earlier activity to the user who just logged in.
   * Never rejects. Resolves to whether the link was stored.
   */
  quickTixIdentifyUser(userId: string): Promise<boolean>;
  /** Call on logout, so that the next visitor starts with a new identity. */
  quickTixResetIdentity(): Promise<void>;
  /** Adds an event to the user's log. Never throws. */
  quickTixLogEvent(name: string, data?: Record<string, unknown>): void;
  /** Reports a caught error as a ticket. Never rejects. */
  quickTixReportError(error: unknown): Promise<QuickTixErrorReportResult>;

  quickTixSubmitTicket(
    input: QuickTixSubmitTicketInput,
  ): Promise<QuickTixTicket | QuickTixTicketUserView>;
  quickTixListTickets(
    filter?: QuickTixTicketListFilter,
  ): Promise<QuickTixTicketPage>;
  quickTixGetTicket(ticketId: string): Promise<QuickTixTicketDetails>;
  quickTixUpdateTicket(
    ticketId: string,
    changes: QuickTixTicketChanges,
  ): Promise<QuickTixTicket | QuickTixTicketUserView>;
  quickTixAddComment(
    ticketId: string,
    input: QuickTixAddCommentInput,
  ): Promise<QuickTixTicketComment>;
  quickTixAddAttachment(
    ticketId: string,
    input: QuickTixAddAttachmentInput,
  ): Promise<QuickTixTicketAttachment>;

  /** Sends buffered events now. Never rejects. */
  quickTixFlush(): Promise<void>;
  /** Sends what is buffered and removes every listener and patch. */
  quickTixShutdown(): Promise<void>;
}
