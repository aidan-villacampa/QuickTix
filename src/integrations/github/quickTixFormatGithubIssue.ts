import type { QuickTixTicket } from "../../shared/quickTixTypes";

const MINIMUM_FENCE = "```";

/**
 * The default issue text. It leaves out user IDs, the environment and the
 * activity trail, because the repository may be public.
 */
export function quickTixFormatGithubIssue(ticket: QuickTixTicket) {
  const body = [
    fenceText(ticket.description),
    "",
    `- QuickTix ticket: \`${ticket.ticketId}\``,
    `- Origin: ${ticket.origin}`,
    `- Priority: ${ticket.priority}`,
    `- Severity: ${ticket.severity}`,
    "",
    "The activity trail and user details are on the QuickTix ticket.",
  ].join("\n");
  return { title: ticket.title, body };
}

/** Inside a code block, user text cannot mention people or link to issues. */
function fenceText(text: string): string {
  const backtickRuns = text.match(/`+/g) ?? [];
  const longestRun = backtickRuns.reduce(
    (longest, run) => (run.length > longest.length ? run : longest),
    "",
  );
  // The fence must be longer than any run of backticks it encloses.
  const fence =
    longestRun.length < MINIMUM_FENCE.length
      ? MINIMUM_FENCE
      : `${longestRun}\``;
  return `${fence}text\n${text}\n${fence}`;
}
