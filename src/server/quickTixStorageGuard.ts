import type { QuickTixStorageAdapter } from "../adapters/QuickTixStorageAdapter";
import { QuickTixError } from "../shared/QuickTixError";

type AdapterMethod = (...parameters: unknown[]) => Promise<unknown>;

/** Turns any driver failure into a `storage_failure` that keeps its cause. */
export function quickTixGuardStorage(
  storage: QuickTixStorageAdapter,
): QuickTixStorageAdapter {
  return new Proxy(storage, {
    get(target, property) {
      const member: unknown = Reflect.get(target, property);
      if (typeof member !== "function") return member;
      const method = member.bind(target) as AdapterMethod;
      return async (...parameters: unknown[]) => {
        try {
          return await method(...parameters);
        } catch (cause) {
          throw toStorageError(cause, String(property));
        }
      };
    },
  });
}

function toStorageError(cause: unknown, methodName: string): QuickTixError {
  if (cause instanceof QuickTixError) return cause;
  return new QuickTixError(
    "storage_failure",
    `Storage adapter method ${methodName} failed`,
    { cause },
  );
}
