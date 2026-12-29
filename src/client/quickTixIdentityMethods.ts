import { QUICKTIX_ROUTE_IDENTITY } from "../shared/quickTixConstants";
import { QuickTixError } from "../shared/QuickTixError";
import type { QuickTixOwner } from "./quickTixBrowserIdentity";
import type { QuickTixClientRuntime } from "./quickTixClientRuntime";
import type { QuickTixClient } from "./quickTixClientTypes";

export type QuickTixIdentityMethods = Pick<
  QuickTixClient,
  "quickTixIdentifyUser" | "quickTixResetIdentity"
>;

export function createQuickTixIdentityMethods(
  runtime: QuickTixClientRuntime,
): QuickTixIdentityMethods {
  const { buffer, identity, reportInternalError } = runtime;
  let linkedAnonymousId: string | null = null;
  return {
    async quickTixIdentifyUser(userId) {
      try {
        const { userId: earlierUserId } = identity.getOwner();
        const isSwitching = earlierUserId !== null && earlierUserId !== userId;
        if (isSwitching) startAfresh(runtime);
        // Claimed before anything is sent, so that a reset or another login in
        // the meantime is noticed.
        const { anonymousId } = identity.claimUser(userId);
        if (anonymousId === linkedAnonymousId) return true;
        linkedAnonymousId = await linkUser(runtime, userId);
        return true;
      } catch (error) {
        reportInternalError(error);
        return false;
      }
    },
    async quickTixResetIdentity() {
      const owner = identity.getOwner();
      await buffer.flush();
      // The next user may have logged in while the last events were sent.
      if (identity.getOwner() === owner) startAfresh(runtime);
    },
  };
}

function startAfresh({ buffer, identity }: QuickTixClientRuntime): void {
  // Events that could not be sent must not follow the next visitor.
  buffer.clear();
  identity.rotate();
}

/** Returns the anonymous ID that the server linked to the user. */
async function linkUser(
  runtime: QuickTixClientRuntime,
  userId: string,
): Promise<string> {
  const { identity } = runtime;
  const owner = identity.getOwner();
  try {
    await sendLink(runtime, owner);
    return owner.anonymousId;
  } catch (error) {
    const isCurrent = identity.getOwner() === owner;
    if (!isCurrent || !isIdentityConflict(error)) throw error;
    // Someone else used this browser and logged out without a reset.
    startAfresh(runtime);
    const nextOwner = identity.claimUser(userId);
    await sendLink(runtime, nextOwner);
    return nextOwner.anonymousId;
  }
}

async function sendLink(
  { sendRequest }: QuickTixClientRuntime,
  owner: QuickTixOwner,
): Promise<void> {
  await sendRequest({
    method: "POST",
    path: `/${QUICKTIX_ROUTE_IDENTITY}`,
    owner,
    body: { userId: owner.userId },
  });
}

function isIdentityConflict(error: unknown): boolean {
  return error instanceof QuickTixError && error.code === "conflict";
}
