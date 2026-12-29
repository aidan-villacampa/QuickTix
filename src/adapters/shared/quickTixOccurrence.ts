import type { QuickTixTicket } from "../../shared/quickTixTypes";
import type {
  QuickTixTicketOccurrence,
  QuickTixTicketStoredChanges,
} from "../QuickTixStorageAdapter";

/** What one more occurrence changes. The caller must hold a lock on the ticket. */
export function quickTixApplyOccurrence(
  { occurrenceCount, affectedUserIds }: QuickTixTicket,
  { affectedUserId, occurredAt }: QuickTixTicketOccurrence,
): QuickTixTicketStoredChanges {
  const isKnown =
    affectedUserId === null || affectedUserIds.includes(affectedUserId);
  return {
    occurrenceCount: occurrenceCount + 1,
    lastOccurredAt: occurredAt,
    updatedAt: occurredAt,
    ...(!isKnown && { affectedUserIds: [...affectedUserIds, affectedUserId] }),
  };
}
