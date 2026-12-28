import type { TixFixStorageAdapter } from "../adapters/TixFixStorageAdapter";
import { TixFixError } from "../shared/TixFixError";

type AdapterMethod = (...parameters: unknown[]) => Promise<unknown>;

/** Turns any driver failure into a `storage_failure` that keeps its cause. */
export function tixFixGuardStorage(
  storage: TixFixStorageAdapter,
): TixFixStorageAdapter {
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

function toStorageError(cause: unknown, methodName: string): TixFixError {
  if (cause instanceof TixFixError) return cause;
  return new TixFixError(
    "storage_failure",
    `Storage adapter method ${methodName} failed`,
    { cause },
  );
}
