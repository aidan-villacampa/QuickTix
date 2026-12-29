import {
  QUICKTIX_ANONYMOUS_ID_STORAGE_KEY,
  QUICKTIX_SESSION_ID_STORAGE_KEY,
} from "../shared/quickTixConstants";
import { quickTixCreateIdentifier } from "../shared/quickTixIdentifiers";
import type { QuickTixInternalErrorListener } from "../shared/quickTixTypes";

/**
 * Whose activity something is. Replaced and never edited, so that comparing
 * references shows whether the identity has changed in the meantime. An
 * anonymous ID never has more than one user, because switching replaces it.
 */
export interface QuickTixOwner {
  readonly anonymousId: string;
  /** The user the host app named. The server never takes this as proof. */
  readonly userId: string | null;
}

export interface QuickTixBrowserIdentity {
  getOwner: () => QuickTixOwner;
  getSessionId: () => string;
  /** Marks the visitor as this user until the next rotation. */
  claimUser: (userId: string) => QuickTixOwner;
  /** Replaces both IDs, so later activity cannot be tied to earlier activity. */
  rotate: () => void;
}

interface StoredId {
  read: () => string;
  renew: () => string;
}

/** Remembers the visitor across pages, or only in memory if storage is blocked. */
export function createQuickTixBrowserIdentity(
  reportInternalError: QuickTixInternalErrorListener,
): QuickTixBrowserIdentity {
  const { storedAnonymousId, storedSessionId } =
    createStoredIds(reportInternalError);
  let sessionId = storedSessionId.read();
  let owner: QuickTixOwner = {
    anonymousId: storedAnonymousId.read(),
    userId: null,
  };
  const startOwner = (anonymousId: string) => {
    owner = { anonymousId, userId: null };
    sessionId = storedSessionId.renew();
  };
  const getOwner = () => {
    // Another tab replaces the stored ID when its user logs out.
    const anonymousId = storedAnonymousId.read();
    if (anonymousId !== owner.anonymousId) startOwner(anonymousId);
    return owner;
  };
  return {
    getOwner,
    getSessionId() {
      getOwner();
      return sessionId;
    },
    claimUser(userId) {
      owner = { ...getOwner(), userId };
      return owner;
    },
    rotate() {
      startOwner(storedAnonymousId.renew());
    },
  };
}

function createStoredIds(reportInternalError: QuickTixInternalErrorListener) {
  return {
    storedAnonymousId: createStoredId(
      "localStorage",
      QUICKTIX_ANONYMOUS_ID_STORAGE_KEY,
      reportInternalError,
    ),
    storedSessionId: createStoredId(
      "sessionStorage",
      QUICKTIX_SESSION_ID_STORAGE_KEY,
      reportInternalError,
    ),
  };
}

function createStoredId(
  storageName: "localStorage" | "sessionStorage",
  key: string,
  reportInternalError: QuickTixInternalErrorListener,
): StoredId {
  let isAvailable = typeof window !== "undefined";
  let current: string | null = null;
  const withStorage = <Result>(action: (storage: Storage) => Result) => {
    if (!isAvailable) return null;
    try {
      // Merely reading the property throws when the browser blocks storage.
      return action(window[storageName]);
    } catch (error) {
      isAvailable = false;
      reportInternalError(error);
      return null;
    }
  };
  const renew = () => {
    const createdId = quickTixCreateIdentifier();
    current = createdId;
    withStorage((storage) => {
      storage.setItem(key, createdId);
    });
    return createdId;
  };
  return {
    read() {
      const stored = withStorage((storage) => storage.getItem(key));
      if (stored) current = stored;
      // A missing entry means that the host app cleared the browser's storage.
      else if (isAvailable || current === null) return renew();
      return current;
    },
    renew,
  };
}
