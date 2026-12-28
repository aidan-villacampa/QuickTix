import {
  TIXFIX_ANONYMOUS_ID_STORAGE_KEY,
  TIXFIX_SESSION_ID_STORAGE_KEY,
} from "../shared/tixFixConstants";
import { tixFixCreateIdentifier } from "../shared/tixFixIdentifiers";
import type { TixFixInternalErrorListener } from "../shared/tixFixTypes";

export interface TixFixBrowserIdentity {
  getAnonymousId: () => string;
  getSessionId: () => string;
  /** Replaces both IDs, so later activity cannot be tied to earlier activity. */
  rotate: () => void;
}

type StorageName = "localStorage" | "sessionStorage";

/** Remembers the visitor across pages, or only in memory if storage is blocked. */
export function createTixFixBrowserIdentity(
  reportInternalError: TixFixInternalErrorListener,
): TixFixBrowserIdentity {
  const createStoredId = (storageName: StorageName, key: string) => {
    const createdId = tixFixCreateIdentifier();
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
  let anonymousId = loadId("localStorage", TIXFIX_ANONYMOUS_ID_STORAGE_KEY);
  let sessionId = loadId("sessionStorage", TIXFIX_SESSION_ID_STORAGE_KEY);
  return {
    getAnonymousId: () => anonymousId,
    getSessionId: () => sessionId,
    rotate() {
      anonymousId = createStoredId(
        "localStorage",
        TIXFIX_ANONYMOUS_ID_STORAGE_KEY,
      );
      sessionId = createStoredId(
        "sessionStorage",
        TIXFIX_SESSION_ID_STORAGE_KEY,
      );
    },
  };
}

function withStorage<Result>(
  storageName: StorageName,
  reportInternalError: TixFixInternalErrorListener,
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
