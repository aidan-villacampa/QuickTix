import { tixFixCreateIdentifier } from "../shared/tixFixIdentifiers";
import type { TixFixTicketHistoryEntry } from "../shared/tixFixTypes";
import type { TixFixServerContext } from "./tixFixServerContext";
import type { TixFixCaller } from "./tixFixServerTypes";

export type TixFixHistoryChange = Pick<
  TixFixTicketHistoryEntry,
  "field" | "previousValue" | "nextValue"
>;

export function tixFixCreateHistoryEntry(
  context: TixFixServerContext,
  caller: TixFixCaller,
  ticketId: string,
  change: TixFixHistoryChange,
): TixFixTicketHistoryEntry {
  return {
    ...change,
    historyId: tixFixCreateIdentifier(),
    ticketId,
    actorId: caller.userId,
    actorRole: caller.role,
    createdAt: context.clock().toISOString(),
  };
}
