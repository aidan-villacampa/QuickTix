import {
  TIXFIX_MAX_EVENTS_PER_BATCH,
  TIXFIX_MILLISECONDS_PER_DAY,
  TIXFIX_MILLISECONDS_PER_MINUTE,
} from "../shared/tixFixConstants";
import { TixFixError } from "../shared/TixFixError";
import {
  tixFixRedactJsonObject,
  tixFixRedactText,
} from "../shared/tixFixRedaction";
import type {
  TixFixLogEvent,
  TixFixLogEventInput,
} from "../shared/tixFixTypes";
import { tixFixResolveCallerScope } from "./tixFixAccess";
import type { TixFixServerContext } from "./tixFixServerContext";
import type { TixFixCaller } from "./tixFixServerTypes";
import {
  tixFixRequireTimestamp,
  tixFixValidateLogEvent,
} from "./tixFixValidation";

/**
 * Stores a batch of events under the caller's identity. `sentAt` is the
 * sender's own clock, used to correct events from devices with a wrong time.
 */
export async function tixFixStoreLogEvents(
  context: TixFixServerContext,
  caller: TixFixCaller,
  events: unknown,
  sentAt: unknown = null,
): Promise<number> {
  assertIdentified(caller);
  if (!Array.isArray(events) || events.length > TIXFIX_MAX_EVENTS_PER_BATCH) {
    throw new TixFixError(
      "invalid_input",
      `events must be a list of at most ${TIXFIX_MAX_EVENTS_PER_BATCH} items`,
    );
  }
  const clockOffset = calculateClockOffset(context, sentAt);
  const prepared = events
    .map(tixFixValidateLogEvent)
    .map((event) => correctTimestamp(context, event, clockOffset))
    .map((event) => redactEvent(context, event))
    .filter((event) => event !== null)
    .map((event) => attachIdentity(event, caller));
  if (prepared.length > 0) {
    await context.storage.tixFixInsertLogEvents(prepared);
  }
  return prepared.length;
}

/** Returns the caller's recent events, oldest first, within the look-back limits. */
export async function tixFixReadLookbackTrail(
  context: TixFixServerContext,
  caller: TixFixCaller,
): Promise<TixFixLogEvent[]> {
  const { maxEvents, maxAgeMinutes } = context.lookback;
  const isUnidentified = caller.userId === null && caller.anonymousId === null;
  if (maxEvents === 0 || isUnidentified) return [];
  const oldest =
    context.clock().getTime() - maxAgeMinutes * TIXFIX_MILLISECONDS_PER_MINUTE;
  const newestFirst = await context.storage.tixFixListLogEvents({
    scope: await tixFixResolveCallerScope(context, caller),
    occurredSince: new Date(oldest).toISOString(),
    limit: maxEvents,
  });
  return newestFirst.reverse();
}

export async function tixFixDeleteExpiredLogEvents(
  context: TixFixServerContext,
): Promise<number> {
  if (context.retentionLogDays === null) return 0;
  const cutoff =
    context.clock().getTime() -
    context.retentionLogDays * TIXFIX_MILLISECONDS_PER_DAY;
  return context.storage.tixFixDeleteLogEventsBefore(
    new Date(cutoff).toISOString(),
  );
}

function assertIdentified(caller: TixFixCaller): void {
  if (caller.userId !== null || caller.anonymousId !== null) return;
  throw new TixFixError(
    "invalid_input",
    "Log events need a user ID or an anonymous ID",
  );
}

function calculateClockOffset(
  context: TixFixServerContext,
  sentAt: unknown,
): number {
  if (sentAt === null || sentAt === undefined) return 0;
  const senderTime = new Date(tixFixRequireTimestamp(sentAt, "sentAt"));
  return context.clock().getTime() - senderTime.getTime();
}

function correctTimestamp(
  context: TixFixServerContext,
  event: TixFixLogEventInput,
  clockOffset: number,
): TixFixLogEventInput {
  const corrected = new Date(event.occurredAt).getTime() + clockOffset;
  const occurredAt = Math.min(corrected, context.clock().getTime());
  return { ...event, occurredAt: new Date(occurredAt).toISOString() };
}

function redactEvent(
  context: TixFixServerContext,
  event: TixFixLogEventInput,
): TixFixLogEventInput | null {
  return context.redact({
    ...event,
    name: tixFixRedactText(event.name),
    data: tixFixRedactJsonObject(event.data),
  });
}

function attachIdentity(
  event: TixFixLogEventInput,
  { userId, anonymousId }: TixFixCaller,
): TixFixLogEvent {
  return { ...event, userId, anonymousId };
}
