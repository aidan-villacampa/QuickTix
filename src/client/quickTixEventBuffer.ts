import {
  QUICKTIX_CLIENT_FLUSH_BATCH_SIZE,
  QUICKTIX_FLUSH_BACKOFF_FACTOR,
  QUICKTIX_MAX_FLUSH_RETRY_MILLISECONDS,
} from "../shared/quickTixConstants";
import type {
  QuickTixInternalErrorListener,
  QuickTixLogEventInput,
} from "../shared/quickTixTypes";
import { QuickTixRequestError } from "./quickTixRequestSender";

export interface QuickTixEventBufferOptions {
  sendBatch: (
    events: QuickTixLogEventInput[],
    isPageClosing: boolean,
  ) => Promise<void>;
  flushIntervalMilliseconds: number;
  maxBufferedEvents: number;
  reportInternalError: QuickTixInternalErrorListener;
}

/** Holds unsent events, sends them in batches and retries after failures. */
export class QuickTixEventBuffer {
  private readonly options: QuickTixEventBufferOptions;
  private events: QuickTixLogEventInput[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private activeFlush: Promise<void> | undefined;
  private retryDelay: number;

  constructor(options: QuickTixEventBufferOptions) {
    this.options = options;
    this.retryDelay = options.flushIntervalMilliseconds;
  }

  add(event: QuickTixLogEventInput): void {
    this.keepNewest([...this.events, event]);
    if (!this.activeFlush) this.scheduleFlush();
  }

  /** Sends everything buffered. Failed batches are kept for a later retry. */
  flush(): Promise<void> {
    this.cancelTimer();
    this.activeFlush ??= this.sendAll().finally(() => {
      this.activeFlush = undefined;
    });
    return this.activeFlush;
  }

  /** Hands everything over at once, because the page is about to go away. */
  flushOnPageClose(): void {
    this.cancelTimer();
    while (this.events.length > 0) {
      this.options
        .sendBatch(this.takeBatch(), true)
        .catch(this.options.reportInternalError);
    }
  }

  clear(): void {
    this.cancelTimer();
    this.events = [];
  }

  private async sendAll(): Promise<void> {
    let shouldContinue = true;
    while (shouldContinue && this.events.length > 0) {
      shouldContinue = await this.sendNextBatch();
    }
  }

  /** Returns whether sending should continue with the next batch. */
  private async sendNextBatch(): Promise<boolean> {
    const batch = this.takeBatch();
    try {
      await this.options.sendBatch(batch, false);
      this.retryDelay = this.options.flushIntervalMilliseconds;
      return true;
    } catch (error) {
      this.options.reportInternalError(error);
      // A batch the server refuses would block every later event forever.
      if (!isRetryable(error)) return true;
      this.keepNewest([...batch, ...this.events]);
      this.scheduleRetry();
      return false;
    }
  }

  private takeBatch(): QuickTixLogEventInput[] {
    return this.events.splice(0, QUICKTIX_CLIENT_FLUSH_BATCH_SIZE);
  }

  private keepNewest(candidates: QuickTixLogEventInput[]): void {
    this.events = candidates.slice(-this.options.maxBufferedEvents);
  }

  private scheduleRetry(): void {
    this.retryDelay = Math.min(
      this.retryDelay * QUICKTIX_FLUSH_BACKOFF_FACTOR,
      QUICKTIX_MAX_FLUSH_RETRY_MILLISECONDS,
    );
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    this.timer ??= setTimeout(() => void this.flush(), this.retryDelay);
  }

  private cancelTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}

function isRetryable(error: unknown): boolean {
  return !(error instanceof QuickTixRequestError) || error.isRetryable;
}
