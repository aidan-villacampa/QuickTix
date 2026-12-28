import { afterEach, describe, expect, it, vi } from "vitest";

import {
  TIXFIX_MAX_JSON_ENTRIES,
  TIXFIX_MAX_JSON_STRING_LENGTH,
  TIXFIX_REDACTED_VALUE,
  TIXFIX_TRUNCATED_VALUE,
} from "../../src/shared/tixFixConstants";
import { TixFixError } from "../../src/shared/TixFixError";
import {
  tixFixBuildFingerprintSource,
  tixFixCreateFingerprint,
  tixFixToErrorDetails,
} from "../../src/shared/tixFixFingerprint";
import { tixFixCreateIdentifier } from "../../src/shared/tixFixIdentifiers";
import {
  tixFixToJsonObject,
  tixFixToJsonValue,
} from "../../src/shared/tixFixJson";
import {
  tixFixRedactJsonObject,
  tixFixRedactText,
} from "../../src/shared/tixFixRedaction";

const UUID_VERSION_4 =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tixFixCreateIdentifier", () => {
  it("creates unique version 4 UUIDs", () => {
    expect(tixFixCreateIdentifier()).toMatch(UUID_VERSION_4);
    expect(tixFixCreateIdentifier()).not.toBe(tixFixCreateIdentifier());
  });

  it("falls back to random bytes when randomUUID is unavailable", () => {
    const realCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array<ArrayBuffer>) =>
        realCrypto.getRandomValues(bytes),
    });
    expect(tixFixCreateIdentifier()).toMatch(UUID_VERSION_4);
  });
});

describe("tixFixToJsonValue", () => {
  it("handles values JSON cannot represent", () => {
    expect(tixFixToJsonValue(undefined)).toBeNull();
    expect(tixFixToJsonValue(Number.NaN)).toBeNull();
    expect(tixFixToJsonValue(() => 1)).toBeNull();
    expect(tixFixToJsonValue(10n)).toBe("10");
    expect(tixFixToJsonValue(new Date("invalid"))).toBeNull();
  });

  it("bounds circular structures, long strings and large arrays", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(JSON.stringify(tixFixToJsonValue(circular))).toContain(
      TIXFIX_TRUNCATED_VALUE,
    );
    const longText = "a".repeat(TIXFIX_MAX_JSON_STRING_LENGTH + 1);
    expect(tixFixToJsonValue(longText)).toMatch(/\[TRUNCATED\]$/);
    const longList = new Array(TIXFIX_MAX_JSON_ENTRIES + 1).fill(0);
    expect(tixFixToJsonValue(longList)).toHaveLength(TIXFIX_MAX_JSON_ENTRIES);
  });

  it("removes characters that databases reject", () => {
    expect(tixFixToJsonValue("a\0b \ud800 c 💳")).toBe("ab \uFFFD c 💳");
  });

  it("drops keys that could pollute a prototype", () => {
    const hostile: unknown = JSON.parse('{"__proto__":{"admin":true},"ok":1}');
    expect(tixFixToJsonObject(hostile)).toEqual({ ok: 1 });
    expect(tixFixToJsonObject(null)).toEqual({});
    expect(tixFixToJsonObject([1])).toEqual({});
  });
});

describe("redaction", () => {
  it("redacts sensitive keys at any depth", () => {
    const redacted = tixFixRedactJsonObject({
      password: "hunter2",
      nested: [{ apiKey: "abc", accessToken: { value: "x" }, kept: "yes" }],
    });
    expect(redacted).toEqual({
      password: TIXFIX_REDACTED_VALUE,
      nested: [
        {
          apiKey: TIXFIX_REDACTED_VALUE,
          accessToken: TIXFIX_REDACTED_VALUE,
          kept: "yes",
        },
      ],
    });
  });

  it.each([
    ["Authorization: Bearer abcdef123456", "abcdef123456"],
    ["/reset?token=s3cr3t&next=1", "s3cr3t"],
    ['{"password":"hunter2"}', "hunter2"],
    ["jwt eyJhbGciOi.eyJzdWIi.c2lnbmF0dXJl end", "eyJzdWIi"],
    ["card 4242 4242 4242 4242 please", "4242 4242"],
    ["card 4242-4242-4242-4242", "4242-4242"],
  ])("removes the secret from %s", (text, secret) => {
    const redacted = tixFixRedactText(text);
    expect(redacted).not.toContain(secret);
    expect(redacted).toContain(TIXFIX_REDACTED_VALUE);
  });

  it("leaves ordinary text and non-card numbers alone", () => {
    const text = "Order 1234567890123 failed at step 3";
    expect(tixFixRedactText(text)).toBe(text);
    expect(tixFixRedactText("")).toBe("");
  });
});

describe("fingerprinting", () => {
  const createError = (message: string, stack: string | null) => ({
    name: "TypeError",
    message,
    stack,
  });

  it("matches the same bug across users, origins and builds", async () => {
    const first = createError(
      "Order 17 missing",
      "TypeError: Order 17 missing\n    at pay (https://a.com/assets/app-B1cD2eF3.js:10:5)",
    );
    const second = createError(
      "Order 98 missing",
      "TypeError: Order 98 missing\n    at pay (https://b.com/assets/app-Z9yX8wV7.js:44:1)",
    );
    expect(tixFixBuildFingerprintSource(first)).toBe(
      tixFixBuildFingerprintSource(second),
    );
    expect(await tixFixCreateFingerprint(first)).toMatch(/^[\da-f]{64}$/);
  });

  it("separates different messages and call sites", async () => {
    const base = await tixFixCreateFingerprint(
      createError("failed", "    at pay (app.js:1:1)"),
    );
    const otherSite = await tixFixCreateFingerprint(
      createError("failed", "    at refund (app.js:1:1)"),
    );
    const otherMessage = await tixFixCreateFingerprint(
      createError("timed out", "    at pay (app.js:1:1)"),
    );
    expect(new Set([base, otherSite, otherMessage]).size).toBe(3);
  });

  it("describes thrown values that are not errors", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(tixFixToErrorDetails("boom").message).toBe("boom");
    expect(tixFixToErrorDetails(undefined).message).toBe("undefined");
    expect(tixFixToErrorDetails({ message: "remote" }).message).toBe("remote");
    expect(tixFixToErrorDetails(circular).message).toBe("[object Object]");
  });
});

describe("TixFixError", () => {
  it("exposes a code, status and cause", () => {
    const cause = new Error("driver");
    const error = new TixFixError("storage_failure", "Failed", { cause });
    expect(error).toMatchObject({
      name: "TixFixError",
      code: "storage_failure",
      httpStatus: 500,
      cause,
    });
  });
});
