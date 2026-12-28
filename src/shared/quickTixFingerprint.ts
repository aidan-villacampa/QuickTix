import {
  QUICKTIX_FINGERPRINT_STACK_FRAMES,
  QUICKTIX_HEX_BYTE_WIDTH,
  QUICKTIX_HEX_RADIX,
} from "./quickTixConstants";
import { quickTixIsPlainRecord } from "./quickTixJson";
import type { QuickTixErrorDetails } from "./quickTixTypes";

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
const HEX_VALUE = /\b0x[0-9a-f]+\b|\b(?=[a-f]*\d)[0-9a-f]{12,}\b/gi;
const NUMBER = /\d+/g;
const URL_ORIGIN = /\b[a-z][a-z\d+.-]*:\/\/[^/\s)]*/gi;
const QUERY_STRING = /\?[^\s:)]*/g;
const LINE_AND_COLUMN = /:\d+(?::\d+)?/g;
const BUILD_HASH = /[-.](?=[a-z_]*\d)[\w]{8,}(?=\.[cm]?js)/gi;
const STACK_FRAME = /^\s*at\s|@.*:\d+/;

/** Normalises anything that can be thrown into a consistent shape. */
export function quickTixToErrorDetails(thrown: unknown): QuickTixErrorDetails {
  if (thrown instanceof Error) {
    return {
      name: thrown.name || "Error",
      message: thrown.message,
      stack: thrown.stack ?? null,
    };
  }
  if (quickTixIsPlainRecord(thrown) && typeof thrown["message"] === "string") {
    const { name, message, stack } = thrown;
    return {
      name: typeof name === "string" ? name : "Error",
      message,
      stack: typeof stack === "string" ? stack : null,
    };
  }
  return {
    name: "NonErrorThrown",
    message: describeThrown(thrown),
    stack: null,
  };
}

/**
 * Builds the text two occurrences of the same bug share. Identifiers, numbers,
 * origins, build hashes and line positions are removed because they vary
 * between users and deployments.
 */
export function quickTixBuildFingerprintSource(
  error: QuickTixErrorDetails,
): string {
  const message = error.message
    .replace(UUID, "<id>")
    .replace(HEX_VALUE, "<id>")
    .replace(NUMBER, "<number>");
  const frames = (error.stack ?? "")
    .split("\n")
    .filter((line) => STACK_FRAME.test(line))
    .slice(0, QUICKTIX_FINGERPRINT_STACK_FRAMES)
    .map(normaliseStackFrame);
  return [error.name, message, ...frames].join("\n");
}

/** Hashes an error to the fingerprint used to group duplicate tickets. */
export async function quickTixCreateFingerprint(
  error: QuickTixErrorDetails,
): Promise<string> {
  const source = new TextEncoder().encode(
    quickTixBuildFingerprintSource(error),
  );
  const digest = await globalThis.crypto.subtle.digest("SHA-256", source);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(QUICKTIX_HEX_RADIX).padStart(QUICKTIX_HEX_BYTE_WIDTH, "0"),
  ).join("");
}

function normaliseStackFrame(frame: string): string {
  return frame
    .trim()
    .replace(URL_ORIGIN, "")
    .replace(QUERY_STRING, "")
    .replace(LINE_AND_COLUMN, "")
    .replace(BUILD_HASH, "");
}

function describeThrown(thrown: unknown): string {
  if (typeof thrown === "string") return thrown;
  try {
    // JSON.stringify returns undefined for undefined, functions and symbols.
    const serialised = JSON.stringify(thrown) as string | undefined;
    return serialised ?? String(thrown);
  } catch {
    return Object.prototype.toString.call(thrown);
  }
}
