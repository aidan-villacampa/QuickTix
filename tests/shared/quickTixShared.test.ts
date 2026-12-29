import { afterEach, describe, expect, it, vi } from "vitest";

import {
  QUICKTIX_MAX_JSON_ENTRIES,
  QUICKTIX_MAX_JSON_STRING_LENGTH,
  QUICKTIX_REDACTED_VALUE,
  QUICKTIX_TRUNCATED_VALUE,
} from "../../src/shared/quickTixConstants";
import { QuickTixError } from "../../src/shared/QuickTixError";
import {
  quickTixBuildFingerprintSource,
  quickTixCreateFingerprint,
  quickTixToErrorDetails,
} from "../../src/shared/quickTixFingerprint";
import { quickTixCreateIdentifier } from "../../src/shared/quickTixIdentifiers";
import {
  quickTixToJsonObject,
  quickTixToJsonValue,
} from "../../src/shared/quickTixJson";
import {
  quickTixRedactBoundedText,
  quickTixRedactJsonObject,
  quickTixRedactText,
} from "../../src/shared/quickTixRedaction";

const UUID_VERSION_4 =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("quickTixCreateIdentifier", () => {
  it("creates unique version 4 UUIDs", () => {
    expect(quickTixCreateIdentifier()).toMatch(UUID_VERSION_4);
    expect(quickTixCreateIdentifier()).not.toBe(quickTixCreateIdentifier());
  });

  it("falls back to random bytes when randomUUID is unavailable", () => {
    const realCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array<ArrayBuffer>) =>
        realCrypto.getRandomValues(bytes),
    });
    expect(quickTixCreateIdentifier()).toMatch(UUID_VERSION_4);
  });
});

describe("quickTixToJsonValue", () => {
  it("handles values JSON cannot represent", () => {
    expect(quickTixToJsonValue(undefined)).toBeNull();
    expect(quickTixToJsonValue(Number.NaN)).toBeNull();
    expect(quickTixToJsonValue(() => 1)).toBeNull();
    expect(quickTixToJsonValue(10n)).toBe("10");
    expect(quickTixToJsonValue(new Date("invalid"))).toBeNull();
  });

  it("bounds circular structures, long strings and large arrays", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(JSON.stringify(quickTixToJsonValue(circular))).toContain(
      QUICKTIX_TRUNCATED_VALUE,
    );
    const longText = "a".repeat(QUICKTIX_MAX_JSON_STRING_LENGTH + 1);
    expect(quickTixToJsonValue(longText)).toMatch(/\[TRUNCATED\]$/);
    const longList = new Array(QUICKTIX_MAX_JSON_ENTRIES + 1).fill(0);
    expect(quickTixToJsonValue(longList)).toHaveLength(
      QUICKTIX_MAX_JSON_ENTRIES,
    );
  });

  it("removes characters that databases reject", () => {
    expect(quickTixToJsonValue("a\0b \ud800 c 💳")).toBe("ab \uFFFD c 💳");
  });

  it("drops keys that could pollute a prototype", () => {
    const hostile: unknown = JSON.parse('{"__proto__":{"admin":true},"ok":1}');
    expect(quickTixToJsonObject(hostile)).toEqual({ ok: 1 });
    expect(quickTixToJsonObject(null)).toEqual({});
    expect(quickTixToJsonObject([1])).toEqual({});
  });
});

describe("redaction", () => {
  it("redacts sensitive keys at any depth", () => {
    const redacted = quickTixRedactJsonObject({
      password: "hunter2",
      nested: [{ apiKey: "abc", accessToken: { value: "x" }, kept: "yes" }],
    });
    expect(redacted).toEqual({
      password: QUICKTIX_REDACTED_VALUE,
      nested: [
        {
          apiKey: QUICKTIX_REDACTED_VALUE,
          accessToken: QUICKTIX_REDACTED_VALUE,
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
    ["url:my-token-value=s3cr3t", "s3cr3t"],
    ["a=1&api_key=s3cr3t&secret=s3cr3t", "s3cr3t"],
    ["card 4242 4242 4242 4242 please", "4242 4242"],
    ["card 4242-4242-4242-4242", "4242-4242"],
  ])("removes the secret from %s", (text, secret) => {
    const redacted = quickTixRedactText(text);
    expect(redacted).not.toContain(secret);
    expect(redacted).toContain(QUICKTIX_REDACTED_VALUE);
  });

  it("redacts before it truncates, and stays within the limit", () => {
    const secret = "eyJhbGciOi.eyJzdWIi.c2lnbmF0dXJl";
    const text = `failed ${secret}`;
    const cutInsideSecret = "failed eyJhbGciOi.eyJz".length;
    const redacted = quickTixRedactBoundedText(
      text,
      cutInsideSecret,
      quickTixRedactText,
    );
    expect(redacted).toBe(`failed ${QUICKTIX_REDACTED_VALUE}`);
    expect(
      quickTixRedactBoundedText("token=a", "token=a".length, (value) =>
        quickTixRedactText(value),
      ),
    ).toHaveLength("token=a".length);
  });

  it("handles hostile text in linear time", () => {
    const repeats = 100_000;
    const startedAt = performance.now();
    quickTixRedactText("a-".repeat(repeats));
    quickTixRedactText("token".repeat(repeats));
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  it("leaves ordinary text and non-card numbers alone", () => {
    const text = "Order 1234567890123 failed at step 3";
    expect(quickTixRedactText(text)).toBe(text);
    expect(quickTixRedactText("")).toBe("");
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
    expect(quickTixBuildFingerprintSource(first)).toBe(
      quickTixBuildFingerprintSource(second),
    );
    expect(await quickTixCreateFingerprint(first)).toMatch(/^[\da-f]{64}$/);
  });

  it("separates different messages and call sites", async () => {
    const base = await quickTixCreateFingerprint(
      createError("failed", "    at pay (app.js:1:1)"),
    );
    const otherSite = await quickTixCreateFingerprint(
      createError("failed", "    at refund (app.js:1:1)"),
    );
    const otherMessage = await quickTixCreateFingerprint(
      createError("timed out", "    at pay (app.js:1:1)"),
    );
    expect(new Set([base, otherSite, otherMessage]).size).toBe(3);
  });

  it("describes thrown values that are not errors", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(quickTixToErrorDetails("boom").message).toBe("boom");
    expect(quickTixToErrorDetails(undefined).message).toBe("undefined");
    expect(quickTixToErrorDetails({ message: "remote" }).message).toBe(
      "remote",
    );
    expect(quickTixToErrorDetails(circular).message).toBe("[object Object]");
  });
});

describe("QuickTixError", () => {
  it("exposes a code, status and cause", () => {
    const cause = new Error("driver");
    const error = new QuickTixError("storage_failure", "Failed", { cause });
    expect(error).toMatchObject({
      name: "QuickTixError",
      code: "storage_failure",
      httpStatus: 500,
      cause,
    });
  });
});
