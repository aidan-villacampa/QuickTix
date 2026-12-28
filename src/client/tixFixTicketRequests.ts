import {
  TIXFIX_ROUTE_ATTACHMENTS,
  TIXFIX_ROUTE_COMMENTS,
  TIXFIX_ROUTE_TICKETS,
} from "../shared/tixFixConstants";
import type { TixFixTicketListFilter } from "../shared/tixFixTypes";
import type { TixFixClientRuntime } from "./tixFixClientRuntime";
import type { TixFixClient } from "./tixFixClientTypes";

export type TixFixTicketRequests = Pick<
  TixFixClient,
  | "tixFixSubmitTicket"
  | "tixFixListTickets"
  | "tixFixGetTicket"
  | "tixFixUpdateTicket"
  | "tixFixAddComment"
  | "tixFixAddAttachment"
>;

const TICKETS_PATH = `/${TIXFIX_ROUTE_TICKETS}`;

/** Unlike logging, these reject with a `TixFixError` the host app can show. */
export function createTixFixTicketRequests({
  buffer,
  sendRequest,
  readEnvironment,
}: TixFixClientRuntime): TixFixTicketRequests {
  return {
    async tixFixSubmitTicket(input) {
      // The ticket copies the stored log, so the log has to arrive first.
      await buffer.flush();
      const environment = { ...readEnvironment(), ...input.environment };
      return sendRequest({
        method: "POST",
        path: TICKETS_PATH,
        body: { ...input, environment },
      });
    },
    tixFixListTickets: (filter = {}) =>
      sendRequest({ method: "GET", path: TICKETS_PATH + buildQuery(filter) }),
    tixFixGetTicket: (ticketId) =>
      sendRequest({ method: "GET", path: buildTicketPath(ticketId) }),
    tixFixUpdateTicket: (ticketId, changes) =>
      sendRequest({
        method: "PATCH",
        path: buildTicketPath(ticketId),
        body: changes,
      }),
    tixFixAddComment: (ticketId, input) =>
      sendRequest({
        method: "POST",
        path: `${buildTicketPath(ticketId)}/${TIXFIX_ROUTE_COMMENTS}`,
        body: input,
      }),
    tixFixAddAttachment: (ticketId, input) =>
      sendRequest({
        method: "POST",
        path: `${buildTicketPath(ticketId)}/${TIXFIX_ROUTE_ATTACHMENTS}`,
        body: input,
      }),
  };
}

function buildTicketPath(ticketId: string): string {
  return `${TICKETS_PATH}/${encodeURIComponent(ticketId)}`;
}

function buildQuery({ statuses, ...filters }: TixFixTicketListFilter): string {
  const parameters = new URLSearchParams();
  for (const status of statuses ?? []) parameters.append("status", status);
  for (const [name, value] of Object.entries(filters)) {
    parameters.set(name, String(value));
  }
  const query = parameters.toString();
  return query && `?${query}`;
}
