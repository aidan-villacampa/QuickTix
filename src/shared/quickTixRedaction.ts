import {
  QUICKTIX_LUHN_DOUBLED_DIGIT_LIMIT,
  QUICKTIX_LUHN_MODULUS,
  QUICKTIX_MAX_CARD_DIGITS,
  QUICKTIX_MIN_CARD_DIGITS,
  QUICKTIX_REDACTED_VALUE,
} from "./quickTixConstants";
import type { QuickTixJsonObject, QuickTixJsonValue } from "./quickTixTypes";

const SENSITIVE_KEY =
  /pass(word|wd|phrase|code)|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|credential|card[-_]?number|credit[-_]?card|cvv|cvc|ssn|social[-_]?security/i;
const JSON_WEB_TOKEN = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g;
const AUTHORIZATION_SCHEME = /\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi;
const SENSITIVE_ASSIGNMENT =
  /\b([\w-]*(?:password|passwd|secret|token|api[-_]?key)[\w-]*)(["']?\s*[=:]\s*["']?)([^\s"'&,;]+)/gi;
const CARD_NUMBER_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g;

/** Removes passwords, tokens and card numbers from free text. */
export function quickTixRedactText(text: string): string {
  return text
    .replace(JSON_WEB_TOKEN, QUICKTIX_REDACTED_VALUE)
    .replace(AUTHORIZATION_SCHEME, `$1 ${QUICKTIX_REDACTED_VALUE}`)
    .replace(SENSITIVE_ASSIGNMENT, `$1$2${QUICKTIX_REDACTED_VALUE}`)
    .replace(CARD_NUMBER_CANDIDATE, (candidate) =>
      isCardNumber(candidate) ? QUICKTIX_REDACTED_VALUE : candidate,
    );
}

/** Redacts sensitive keys outright and scans every remaining string. */
export function quickTixRedactJsonObject(
  source: QuickTixJsonObject,
): QuickTixJsonObject {
  return Object.fromEntries(
    Object.entries(source).map(([key, value]) => [
      key,
      SENSITIVE_KEY.test(key)
        ? QUICKTIX_REDACTED_VALUE
        : redactJsonValue(value),
    ]),
  );
}

function redactJsonValue(value: QuickTixJsonValue): QuickTixJsonValue {
  if (typeof value === "string") return quickTixRedactText(value);
  if (Array.isArray(value)) return value.map(redactJsonValue);
  if (typeof value === "object" && value !== null) {
    return quickTixRedactJsonObject(value);
  }
  return value;
}

function isCardNumber(candidate: string): boolean {
  const digits = Array.from(candidate.replace(/\D/g, ""), Number);
  const hasCardLength =
    digits.length >= QUICKTIX_MIN_CARD_DIGITS &&
    digits.length <= QUICKTIX_MAX_CARD_DIGITS;
  return hasCardLength && passesLuhnCheck(digits);
}

function passesLuhnCheck(digits: number[]): boolean {
  let shouldDouble = false;
  let checksum = 0;
  for (const digit of [...digits].reverse()) {
    checksum += shouldDouble ? doubleLuhnDigit(digit) : digit;
    shouldDouble = !shouldDouble;
  }
  return checksum % QUICKTIX_LUHN_MODULUS === 0;
}

function doubleLuhnDigit(digit: number): number {
  const doubled = digit + digit;
  return doubled > QUICKTIX_LUHN_DOUBLED_DIGIT_LIMIT
    ? doubled - QUICKTIX_LUHN_DOUBLED_DIGIT_LIMIT
    : doubled;
}
