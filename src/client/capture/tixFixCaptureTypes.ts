import type { TixFixLogEventKind } from "../../shared/tixFixTypes";

export interface TixFixCaptureContext {
  endpoint: string;
  record(
    kind: TixFixLogEventKind,
    name: string,
    data: Record<string, unknown>,
  ): void;
  reportError(thrown: unknown): void;
  /** Runs `action` so that a TixFix fault cannot reach the host app. */
  contain(action: () => void): void;
}

/** Starts one capture source and returns the function that removes it. */
export type TixFixCaptureInstaller = (
  context: TixFixCaptureContext,
) => () => void;
