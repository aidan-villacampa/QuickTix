import {
  QUICKTIX_CLIENT_FLUSH_BATCH_SIZE,
  QUICKTIX_CLIENT_MAX_BATCH_BYTES,
  QUICKTIX_CLIENT_PAGE_CLOSE_BYTES,
  QUICKTIX_CLIENT_REQUEST_OVERHEAD_BYTES,
  QUICKTIX_FLUSH_BACKOFF_FACTOR,
  QUICKTIX_MAX_FLUSH_RETRY_MILLISECONDS,
  QUICKTIX_MAX_REQUEST_BODY_BYTES,
  QUICKTIX_REFUSED_BATCH_DIVISOR,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import type {
  QuickTixInternalErrorListener,
  QuickTixLogEventInput,
} from "../shared/quickTixTypes";
import type { QuickTixOwner } from "./quickTixBrowserIdentity";
import { QuickTixRequestError } from "./quickTixRequestSender";

export interface QuickTixEventBatch {
  owner: QuickTixOwner;
  events: QuickTixLogEventInput[];
  isPageClosing: boolean;
}

export interface QuickTixEventBufferOptions {
  sendBatch: (batch: QuickTixEventBatch) => Promise<void>;
  flushIntervalMilliseconds: number;
  maxBufferedEvents: number;
  reportInternalError: QuickTixInternalErrorListener;
}

interface BufferedEvent {
  event: QuickTixLogEventInput;
  /** Whose event it is, whoever is logged in by the time it is sent. */
  owner: QuickTixOwner;
  byteLength: number;
}

/** Holds unsent events, sends them in batches and retries after failures. */
export class QuickTixEventBuffer {
  private readonly options: QuickTixEventBufferOptions;
  private entries: BufferedEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private activeFlush: Promise<void> | undefined;
  private retryDelay: number;
  private maxBatchBytes = QUICKTIX_CLIENT_MAX_BATCH_BYTES;
  private isOverflowing = false;

  constructor(options: QuickTixEventBufferOptions) {
    this.options = options;
    this.retryDelay = options.flushIntervalMilliseconds;
  }

  add(event: QuickTixLogEventInput, owner: QuickTixOwner): void {
    const byteLength = measureEvent(event);
    if (
      byteLength >
      QUICKTIX_MAX_REQUEST_BODY_BYTES - QUICKTIX_CLIENT_REQUEST_OVERHEAD_BYTES
    ) {
      throw new QuickTixError(
        "payload_too_large",
        "An event was dropped because no request could hold it",
      );
    }
    this.keepNewest([...this.entries, { event, owner, byteLength }]);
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

  /**
   * Hands over what browsers let a closing page send. The rest stays buffered,
   * because a page that was only hidden can still send it later.
   */
  flushOnPageClose(): void {
    this.cancelTimer();
    let remainingBytes = QUICKTIX_CLIENT_PAGE_CLOSE_BYTES;
    const fits = ({ byteLength }: BufferedEvent) =>
      byteLength + QUICKTIX_CLIENT_REQUEST_OVERHEAD_BYTES <= remainingBytes;
    const tooLarge = this.entries.filter((entry) => !fits(entry));
    this.entries = this.entries.filter(fits);
    while (this.entries[0] && fits(this.entries[0])) {
      const batch = this.takeBatch(
        remainingBytes - QUICKTIX_CLIENT_REQUEST_OVERHEAD_BYTES,
      );
      remainingBytes -=
        sumBytes(batch) + QUICKTIX_CLIENT_REQUEST_OVERHEAD_BYTES;
      void this.sendOnPageClose(batch);
    }
    this.keepNewest([...tooLarge, ...this.entries]);
    if (this.entries.length > 0) this.scheduleFlush();
  }

  clear(): void {
    this.cancelTimer();
    this.entries = [];
  }

  private async sendAll(): Promise<void> {
    let shouldContinue = true;
    while (shouldContinue && this.entries.length > 0) {
      shouldContinue = await this.sendNextBatch();
    }
  }

  /** Returns whether sending should continue with the next batch. */
  private async sendNextBatch(): Promise<boolean> {
    const batch = this.takeBatch(this.maxBatchBytes);
    try {
      await this.send(batch, false);
      this.retryDelay = this.options.flushIntervalMilliseconds;
      this.isOverflowing = false;
      return true;
    } catch (error) {
      if (isTooLarge(error) && batch.length > 1) {
        // A proxy in front of the server can allow less than the server does.
        this.maxBatchBytes = sumBytes(batch) / QUICKTIX_REFUSED_BATCH_DIVISOR;
        this.keepNewest([...batch, ...this.entries]);
        return true;
      }
      this.options.reportInternalError(error);
      // A batch the server refuses would block every later event forever.
      if (!isRetryable(error)) return true;
      this.keepNewest([...batch, ...this.entries]);
      this.scheduleRetry();
      return false;
    }
  }

  private async sendOnPageClose(batch: BufferedEvent[]): Promise<void> {
    try {
      await this.send(batch, true);
    } catch (error) {
      this.options.reportInternalError(error);
      if (!isRetryable(error)) return;
      this.keepNewest([...batch, ...this.entries]);
      if (!this.activeFlush) this.scheduleFlush();
    }
  }

  private async send(
    batch: BufferedEvent[],
    isPageClosing: boolean,
  ): Promise<void> {
    const [first] = batch;
    if (!first) return;
    const events = batch.map(({ event }) => event);
    await this.options.sendBatch({ owner: first.owner, events, isPageClosing });
  }

  /** Takes the oldest events of one owner that fit, and always at least one. */
  private takeBatch(maxBytes: number): BufferedEvent[] {
    const [first] = this.entries;
    let totalBytes = 0;
    const end = this.entries.findIndex(({ owner, byteLength }, index) => {
      totalBytes += byteLength;
      if (index === 0) return false;
      return (
        index >= QUICKTIX_CLIENT_FLUSH_BATCH_SIZE ||
        totalBytes > maxBytes ||
        owner.anonymousId !== first?.owner.anonymousId
      );
    });
    return this.entries.splice(0, end === -1 ? this.entries.length : end);
  }

  private keepNewest(candidates: BufferedEvent[]): void {
    this.entries = candidates.slice(-this.options.maxBufferedEvents);
    if (this.entries.length === candidates.length || this.isOverflowing) return;
    // Reported once, because every further event would report it again.
    this.isOverflowing = true;
    this.options.reportInternalError(
      new QuickTixError(
        "request_failed",
        "The buffer is full, so the oldest unsent events are being dropped",
      ),
    );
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

/** Counts bytes as they are sent, including the comma between two events. */
function measureEvent(event: QuickTixLogEventInput): number {
  return new TextEncoder().encode(`${JSON.stringify(event)},`).byteLength;
}

function sumBytes(entries: BufferedEvent[]): number {
  return entries.reduce((total, { byteLength }) => total + byteLength, 0);
}

function isRetryable(error: unknown): boolean {
  return !(error instanceof QuickTixRequestError) || error.isRetryable;
}

function isTooLarge(error: unknown): boolean {
  return error instanceof QuickTixError && error.code === "payload_too_large";
}
