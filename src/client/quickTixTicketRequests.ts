import {
  QUICKTIX_ROUTE_ATTACHMENTS,
  QUICKTIX_ROUTE_COMMENTS,
  QUICKTIX_ROUTE_TICKETS,
} from "../shared/quickTixConstants";
import type { QuickTixTicketListFilter } from "../shared/quickTixTypes";
import type { QuickTixClientRuntime } from "./quickTixClientRuntime";
import type { QuickTixClient } from "./quickTixClientTypes";

export type QuickTixTicketRequests = Pick<
  QuickTixClient,
  | "quickTixSubmitTicket"
  | "quickTixListTickets"
  | "quickTixGetTicket"
  | "quickTixUpdateTicket"
  | "quickTixAddComment"
  | "quickTixAddAttachment"
>;

const TICKETS_PATH = `/${QUICKTIX_ROUTE_TICKETS}`;

/** Unlike logging, these reject with a `QuickTixError` the host app can show. */
export function createQuickTixTicketRequests({
  buffer,
  sendRequest,
  readEnvironment,
}: QuickTixClientRuntime): QuickTixTicketRequests {
  return {
    async quickTixSubmitTicket(input) {
      // The ticket copies the stored log, so the log has to arrive first.
      await buffer.flush();
      const environment = { ...readEnvironment(), ...input.environment };
      return sendRequest({
        method: "POST",
        path: TICKETS_PATH,
        body: { ...input, environment },
      });
    },
    quickTixListTickets: (filter = {}) =>
      sendRequest({ method: "GET", path: TICKETS_PATH + buildQuery(filter) }),
    quickTixGetTicket: (ticketId) =>
      sendRequest({ method: "GET", path: buildTicketPath(ticketId) }),
    quickTixUpdateTicket: (ticketId, changes) =>
      sendRequest({
        method: "PATCH",
        path: buildTicketPath(ticketId),
        body: changes,
      }),
    quickTixAddComment: (ticketId, input) =>
      sendRequest({
        method: "POST",
        path: `${buildTicketPath(ticketId)}/${QUICKTIX_ROUTE_COMMENTS}`,
        body: input,
      }),
    quickTixAddAttachment: (ticketId, input) =>
      sendRequest({
        method: "POST",
        path: `${buildTicketPath(ticketId)}/${QUICKTIX_ROUTE_ATTACHMENTS}`,
        body: input,
      }),
  };
}

function buildTicketPath(ticketId: string): string {
  return `${TICKETS_PATH}/${encodeURIComponent(ticketId)}`;
}

function buildQuery({
  statuses,
  ...filters
}: QuickTixTicketListFilter): string {
  const parameters = new URLSearchParams();
  for (const status of statuses ?? []) parameters.append("status", status);
  for (const [name, value] of Object.entries(filters)) {
    parameters.set(name, String(value));
  }
  const query = parameters.toString();
  return query && `?${query}`;
}
