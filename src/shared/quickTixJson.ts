import {
  QUICKTIX_MAX_JSON_DEPTH,
  QUICKTIX_MAX_JSON_ENTRIES,
  QUICKTIX_MAX_JSON_STRING_LENGTH,
  QUICKTIX_TRUNCATED_VALUE,
} from "./quickTixConstants";
import type { QuickTixJsonObject, QuickTixJsonValue } from "./quickTixTypes";

const UNPAIRED_SURROGATE = /\p{Surrogate}/gu;
const REPLACEMENT_CHARACTER = "\uFFFD";
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function quickTixIsPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Removes NUL characters and unpaired surrogates. Databases such as
 * PostgreSQL reject both, which would fail the whole write.
 */
export function quickTixCleanText(text: string): string {
  return text
    .replaceAll("\0", "")
    .replace(UNPAIRED_SURROGATE, REPLACEMENT_CHARACTER);
}

/**
 * Converts any value into bounded, JSON-safe data. Depth, entry count and
 * string length are capped, which also makes circular structures safe.
 */
export function quickTixToJsonValue(
  value: unknown,
  depth = 0,
): QuickTixJsonValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return truncateString(value);
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "object") return objectToJsonValue(value, depth);
  if (typeof value === "bigint") return value.toString();
  return null;
}

export function quickTixToJsonObject(value: unknown): QuickTixJsonObject {
  if (!quickTixIsPlainRecord(value)) return {};
  return recordToJsonObject(value, 0);
}

function truncateString(value: string): string {
  if (value.length <= QUICKTIX_MAX_JSON_STRING_LENGTH) {
    return quickTixCleanText(value);
  }
  const kept = value.slice(0, QUICKTIX_MAX_JSON_STRING_LENGTH);
  return quickTixCleanText(kept) + QUICKTIX_TRUNCATED_VALUE;
}

function objectToJsonValue(value: object, depth: number): QuickTixJsonValue {
  if (depth >= QUICKTIX_MAX_JSON_DEPTH) return QUICKTIX_TRUNCATED_VALUE;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (value instanceof Error) {
    return { name: value.name, message: truncateString(value.message) };
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, QUICKTIX_MAX_JSON_ENTRIES)
      .map((item) => quickTixToJsonValue(item, depth + 1));
  }
  return recordToJsonObject(value as Record<string, unknown>, depth);
}

function recordToJsonObject(
  record: Record<string, unknown>,
  depth: number,
): QuickTixJsonObject {
  const safeEntries = Object.entries(record)
    .filter(([key, value]) => !UNSAFE_KEYS.has(key) && value !== undefined)
    .slice(0, QUICKTIX_MAX_JSON_ENTRIES)
    .map(
      ([key, value]) =>
        [
          quickTixCleanText(key),
          quickTixToJsonValue(value, depth + 1),
        ] as const,
    );
  return Object.fromEntries(safeEntries);
}
