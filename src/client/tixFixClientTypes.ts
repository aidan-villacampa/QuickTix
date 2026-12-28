import type {
  TixFixAddAttachmentInput,
  TixFixAddCommentInput,
  TixFixErrorReportResult,
  TixFixInternalErrorListener,
  TixFixJsonObject,
  TixFixRedactHook,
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

/** Every source is on by default. Set one to `false` to switch it off. */
export interface TixFixCaptureConfig {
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

export interface TixFixTransportRequest {
  method: "GET" | "POST" | "PATCH";
  /** Path below the endpoint, starting with a slash and including any query. */
  path: string;
  headers: Record<string, string>;
  body: TixFixJsonObject | null;
  /** The page is going away, so the request has to outlive it. */
  isPageClosing: boolean;
}

export interface TixFixTransportResponse {
  status: number;
  /** The parsed JSON response, or `null` when there is none. */
  body: unknown;
}

/** Reject to signal a network failure. Events are then kept and retried. */
export type TixFixTransport = (
  request: TixFixTransportRequest,
) => Promise<TixFixTransportResponse>;

export interface TixFixClientConfig {
  /** URL the server handler is mounted at. Default `/api/tixfix`. */
  endpoint?: string;
  capture?: TixFixCaptureConfig;
  /** Report uncaught errors as tickets. Default `true`. */
  autoTicketOnError?: boolean;
  /** Runs on every event, after the built-in redaction. */
  redact?: TixFixRedactHook;
  /** Extra detail for every ticket, such as the app version. */
  environment?: TixFixJsonObject;
  /** Extra request headers, such as an authorization token. */
  getHeaders?: () => Promise<Record<string, string>> | Record<string, string>;
  /** Replaces the built-in `fetch` transport. */
  transport?: TixFixTransport;
  /** Delay before captured events are sent. Default 5000. */
  flushIntervalMilliseconds?: number;
  /** Unsent events kept while offline. The oldest are dropped. Default 500. */
  maxBufferedEvents?: number;
  /** Receives failures TixFix contains. Default: `console.warn`. */
  onInternalError?: TixFixInternalErrorListener;
}

export interface TixFixClient {
  /**
   * Links this browser's earlier activity to the user who just logged in.
   * Never rejects. Resolves to whether the link was stored.
   */
  tixFixIdentifyUser(userId: string): Promise<boolean>;
  /** Call on logout, so that the next visitor starts with a new identity. */
  tixFixResetIdentity(): Promise<void>;
  /** Adds an event to the user's log. Never throws. */
  tixFixLogEvent(name: string, data?: Record<string, unknown>): void;
  /** Reports a caught error as a ticket. Never rejects. */
  tixFixReportError(error: unknown): Promise<TixFixErrorReportResult>;

  tixFixSubmitTicket(
    input: TixFixSubmitTicketInput,
  ): Promise<TixFixTicket | TixFixTicketUserView>;
  tixFixListTickets(filter?: TixFixTicketListFilter): Promise<TixFixTicketPage>;
  tixFixGetTicket(ticketId: string): Promise<TixFixTicketDetails>;
  tixFixUpdateTicket(
    ticketId: string,
    changes: TixFixTicketChanges,
  ): Promise<TixFixTicket | TixFixTicketUserView>;
  tixFixAddComment(
    ticketId: string,
    input: TixFixAddCommentInput,
  ): Promise<TixFixTicketComment>;
  tixFixAddAttachment(
    ticketId: string,
    input: TixFixAddAttachmentInput,
  ): Promise<TixFixTicketAttachment>;

  /** Sends buffered events now. Never rejects. */
  tixFixFlush(): Promise<void>;
  /** Sends what is buffered and removes every listener and patch. */
  tixFixShutdown(): Promise<void>;
}
