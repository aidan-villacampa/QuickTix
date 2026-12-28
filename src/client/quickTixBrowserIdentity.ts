import {
  QUICKTIX_ANONYMOUS_ID_STORAGE_KEY,
  QUICKTIX_SESSION_ID_STORAGE_KEY,
} from "../shared/quickTixConstants";
import { quickTixCreateIdentifier } from "../shared/quickTixIdentifiers";
import type { QuickTixInternalErrorListener } from "../shared/quickTixTypes";

export interface QuickTixBrowserIdentity {
  getAnonymousId: () => string;
  getSessionId: () => string;
  /** Replaces both IDs, so later activity cannot be tied to earlier activity. */
  rotate: () => void;
}

type StorageName = "localStorage" | "sessionStorage";

/** Remembers the visitor across pages, or only in memory if storage is blocked. */
export function createQuickTixBrowserIdentity(
  reportInternalError: QuickTixInternalErrorListener,
): QuickTixBrowserIdentity {
  const createStoredId = (storageName: StorageName, key: string) => {
    const createdId = quickTixCreateIdentifier();
    withStorage(storageName, reportInternalError, (storage) => {
      storage.setItem(key, createdId);
    });
    return createdId;
  };
  const loadId = (storageName: StorageName, key: string) => {
    const storedId = withStorage(storageName, reportInternalError, (storage) =>
      storage.getItem(key),
    );
    return storedId ?? createStoredId(storageName, key);
  };
  let anonymousId = loadId("localStorage", QUICKTIX_ANONYMOUS_ID_STORAGE_KEY);
  let sessionId = loadId("sessionStorage", QUICKTIX_SESSION_ID_STORAGE_KEY);
  return {
    getAnonymousId: () => anonymousId,
    getSessionId: () => sessionId,
    rotate() {
      anonymousId = createStoredId(
        "localStorage",
        QUICKTIX_ANONYMOUS_ID_STORAGE_KEY,
      );
      sessionId = createStoredId(
        "sessionStorage",
        QUICKTIX_SESSION_ID_STORAGE_KEY,
      );
    },
  };
}

function withStorage<Result>(
  storageName: StorageName,
  reportInternalError: QuickTixInternalErrorListener,
  action: (storage: Storage) => Result,
): Result | null {
  if (typeof window === "undefined") return null;
  try {
    // Merely reading the property throws when the browser blocks storage.
    return action(window[storageName]);
  } catch (error) {
    reportInternalError(error);
    return null;
  }
}
