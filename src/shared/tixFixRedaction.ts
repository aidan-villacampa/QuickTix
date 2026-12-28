import {
  TIXFIX_LUHN_DOUBLED_DIGIT_LIMIT,
  TIXFIX_LUHN_MODULUS,
  TIXFIX_MAX_CARD_DIGITS,
  TIXFIX_MIN_CARD_DIGITS,
  TIXFIX_REDACTED_VALUE,
} from "./tixFixConstants";
import type { TixFixJsonObject, TixFixJsonValue } from "./tixFixTypes";

const SENSITIVE_KEY =
  /pass(word|wd|phrase|code)|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|credential|card[-_]?number|credit[-_]?card|cvv|cvc|ssn|social[-_]?security/i;
const JSON_WEB_TOKEN = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g;
const AUTHORIZATION_SCHEME = /\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi;
const SENSITIVE_ASSIGNMENT =
  /\b([\w-]*(?:password|passwd|secret|token|api[-_]?key)[\w-]*)(["']?\s*[=:]\s*["']?)([^\s"'&,;]+)/gi;
const CARD_NUMBER_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g;

/** Removes passwords, tokens and card numbers from free text. */
export function tixFixRedactText(text: string): string {
  return text
    .replace(JSON_WEB_TOKEN, TIXFIX_REDACTED_VALUE)
    .replace(AUTHORIZATION_SCHEME, `$1 ${TIXFIX_REDACTED_VALUE}`)
    .replace(SENSITIVE_ASSIGNMENT, `$1$2${TIXFIX_REDACTED_VALUE}`)
    .replace(CARD_NUMBER_CANDIDATE, (candidate) =>
      isCardNumber(candidate) ? TIXFIX_REDACTED_VALUE : candidate,
    );
}

/** Redacts sensitive keys outright and scans every remaining string. */
export function tixFixRedactJsonObject(
  source: TixFixJsonObject,
): TixFixJsonObject {
  return Object.fromEntries(
    Object.entries(source).map(([key, value]) => [
      key,
      SENSITIVE_KEY.test(key) ? TIXFIX_REDACTED_VALUE : redactJsonValue(value),
    ]),
  );
}

function redactJsonValue(value: TixFixJsonValue): TixFixJsonValue {
  if (typeof value === "string") return tixFixRedactText(value);
  if (Array.isArray(value)) return value.map(redactJsonValue);
  if (typeof value === "object" && value !== null) {
    return tixFixRedactJsonObject(value);
  }
  return value;
}

function isCardNumber(candidate: string): boolean {
  const digits = Array.from(candidate.replace(/\D/g, ""), Number);
  const hasCardLength =
    digits.length >= TIXFIX_MIN_CARD_DIGITS &&
    digits.length <= TIXFIX_MAX_CARD_DIGITS;
  return hasCardLength && passesLuhnCheck(digits);
}

function passesLuhnCheck(digits: number[]): boolean {
  let shouldDouble = false;
  let checksum = 0;
  for (const digit of [...digits].reverse()) {
    checksum += shouldDouble ? doubleLuhnDigit(digit) : digit;
    shouldDouble = !shouldDouble;
  }
  return checksum % TIXFIX_LUHN_MODULUS === 0;
}

function doubleLuhnDigit(digit: number): number {
  const doubled = digit + digit;
  return doubled > TIXFIX_LUHN_DOUBLED_DIGIT_LIMIT
    ? doubled - TIXFIX_LUHN_DOUBLED_DIGIT_LIMIT
    : doubled;
}
