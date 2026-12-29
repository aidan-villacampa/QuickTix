import {
  QUICKTIX_ROUTE_ATTACHMENTS,
  QUICKTIX_ROUTE_COMMENTS,
  QUICKTIX_ROUTE_TICKETS,
} from "../shared/quickTixConstants";
import type {
  QuickTixSubmitTicketInput,
  QuickTixTicket,
  QuickTixTicketListFilter,
  QuickTixTicketUserView,
} from "../shared/quickTixTypes";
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
export function createQuickTixTicketRequests(
  runtime: QuickTixClientRuntime,
): QuickTixTicketRequests {
  const { sendRequest } = runtime;
  return {
    quickTixSubmitTicket: (input) => submitTicket(runtime, input),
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

async function submitTicket(
  { buffer, identity, sendRequest, readEnvironment }: QuickTixClientRuntime,
  input: QuickTixSubmitTicketInput,
): Promise<QuickTixTicket | QuickTixTicketUserView> {
  const owner = identity.getOwner();
  // The ticket copies the stored log, so the log has to arrive first.
  await buffer.flush();
  const environment = { ...readEnvironment(), ...input.environment };
  return sendRequest({
    method: "POST",
    path: TICKETS_PATH,
    owner,
    body: { ...input, environment },
  });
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
