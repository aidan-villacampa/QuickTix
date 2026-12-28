import {
  QUICKTIX_MAX_EVENTS_PER_BATCH,
  QUICKTIX_MILLISECONDS_PER_DAY,
  QUICKTIX_MILLISECONDS_PER_MINUTE,
} from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import {
  quickTixRedactJsonObject,
  quickTixRedactText,
} from "../shared/quickTixRedaction";
import type {
  QuickTixLogEvent,
  QuickTixLogEventInput,
} from "../shared/quickTixTypes";
import { quickTixResolveCallerScope } from "./quickTixAccess";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type { QuickTixCaller } from "./quickTixServerTypes";
import {
  quickTixRequireTimestamp,
  quickTixValidateLogEvent,
} from "./quickTixValidation";

/**
 * Stores a batch of events under the caller's identity. `sentAt` is the
 * sender's own clock, used to correct events from devices with a wrong time.
 */
export async function quickTixStoreLogEvents(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  events: unknown,
  sentAt: unknown = null,
): Promise<number> {
  assertIdentified(caller);
  if (!Array.isArray(events) || events.length > QUICKTIX_MAX_EVENTS_PER_BATCH) {
    throw new QuickTixError(
      "invalid_input",
      `events must be a list of at most ${QUICKTIX_MAX_EVENTS_PER_BATCH} items`,
    );
  }
  const clockOffset = calculateClockOffset(context, sentAt);
  const prepared = events
    .map(quickTixValidateLogEvent)
    .map((event) => correctTimestamp(context, event, clockOffset))
    .map((event) => redactEvent(context, event))
    .filter((event) => event !== null)
    .map((event) => attachIdentity(event, caller));
  if (prepared.length > 0) {
    await context.storage.quickTixInsertLogEvents(prepared);
  }
  return prepared.length;
}

/** Returns the caller's recent events, oldest first, within the look-back limits. */
export async function quickTixReadLookbackTrail(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
): Promise<QuickTixLogEvent[]> {
  const { maxEvents, maxAgeMinutes } = context.lookback;
  const isUnidentified = caller.userId === null && caller.anonymousId === null;
  if (maxEvents === 0 || isUnidentified) return [];
  const oldest =
    context.clock().getTime() -
    maxAgeMinutes * QUICKTIX_MILLISECONDS_PER_MINUTE;
  const newestFirst = await context.storage.quickTixListLogEvents({
    scope: await quickTixResolveCallerScope(context, caller),
    occurredSince: new Date(oldest).toISOString(),
    limit: maxEvents,
  });
  return newestFirst.reverse();
}

export async function quickTixDeleteExpiredLogEvents(
  context: QuickTixServerContext,
): Promise<number> {
  if (context.retentionLogDays === null) return 0;
  const cutoff =
    context.clock().getTime() -
    context.retentionLogDays * QUICKTIX_MILLISECONDS_PER_DAY;
  return context.storage.quickTixDeleteLogEventsBefore(
    new Date(cutoff).toISOString(),
  );
}

function assertIdentified(caller: QuickTixCaller): void {
  if (caller.userId !== null || caller.anonymousId !== null) return;
  throw new QuickTixError(
    "invalid_input",
    "Log events need a user ID or an anonymous ID",
  );
}

function calculateClockOffset(
  context: QuickTixServerContext,
  sentAt: unknown,
): number {
  if (sentAt === null || sentAt === undefined) return 0;
  const senderTime = new Date(quickTixRequireTimestamp(sentAt, "sentAt"));
  return context.clock().getTime() - senderTime.getTime();
}

function correctTimestamp(
  context: QuickTixServerContext,
  event: QuickTixLogEventInput,
  clockOffset: number,
): QuickTixLogEventInput {
  const corrected = new Date(event.occurredAt).getTime() + clockOffset;
  const occurredAt = Math.min(corrected, context.clock().getTime());
  return { ...event, occurredAt: new Date(occurredAt).toISOString() };
}

function redactEvent(
  context: QuickTixServerContext,
  event: QuickTixLogEventInput,
): QuickTixLogEventInput | null {
  return context.redact({
    ...event,
    name: quickTixRedactText(event.name),
    data: quickTixRedactJsonObject(event.data),
  });
}

function attachIdentity(
  event: QuickTixLogEventInput,
  { userId, anonymousId }: QuickTixCaller,
): QuickTixLogEvent {
  return { ...event, userId, anonymousId };
}
