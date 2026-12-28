import type { QuickTixLogEventKind } from "../../shared/quickTixTypes";

export interface QuickTixCaptureContext {
  endpoint: string;
  record(
    kind: QuickTixLogEventKind,
    name: string,
    data: Record<string, unknown>,
  ): void;
  reportError(thrown: unknown): void;
  /** Runs `action` so that a QuickTix fault cannot reach the host app. */
  contain(action: () => void): void;
}

/** Starts one capture source and returns the function that removes it. */
export type QuickTixCaptureInstaller = (
  context: QuickTixCaptureContext,
) => () => void;
