import { quickTixCreateIdentifier } from "../shared/quickTixIdentifiers";
import type { QuickTixTicketHistoryEntry } from "../shared/quickTixTypes";
import type { QuickTixServerContext } from "./quickTixServerContext";
import type { QuickTixCaller } from "./quickTixServerTypes";

export type QuickTixHistoryChange = Pick<
  QuickTixTicketHistoryEntry,
  "field" | "previousValue" | "nextValue"
>;

export function quickTixCreateHistoryEntry(
  context: QuickTixServerContext,
  caller: QuickTixCaller,
  ticketId: string,
  change: QuickTixHistoryChange,
): QuickTixTicketHistoryEntry {
  return {
    ...change,
    historyId: quickTixCreateIdentifier(),
    ticketId,
    actorId: caller.userId,
    actorRole: caller.role,
    createdAt: context.clock().toISOString(),
  };
}
