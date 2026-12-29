import {
  QUICKTIX_LUHN_DOUBLED_DIGIT_LIMIT,
  QUICKTIX_LUHN_MODULUS,
  QUICKTIX_MAX_CARD_DIGITS,
  QUICKTIX_MIN_CARD_DIGITS,
  QUICKTIX_REDACTED_VALUE,
  QUICKTIX_REDACTION_LOOKAHEAD_LENGTH,
} from "./quickTixConstants";
import { quickTixCleanText } from "./quickTixJson";
import type {
  QuickTixJsonObject,
  QuickTixJsonValue,
  QuickTixTextRedactor,
} from "./quickTixTypes";

const SENSITIVE_KEY =
  /pass(word|wd|phrase|code)|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|credential|card[-_]?number|credit[-_]?card|cvv|cvc|ssn|social[-_]?security/i;
const JSON_WEB_TOKEN = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g;
const AUTHORIZATION_SCHEME = /\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi;
// Starting only where a name starts keeps the time linear on hostile input.
const SENSITIVE_ASSIGNMENT =
  /(^|[^\w-])(?=[\w-]*(?:password|passwd|secret|token|api[-_]?key))([\w-]+["']?\s*[=:]\s*["']?)[^\s"'&,;]+/gi;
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

/**
 * Redacts text and limits its length. Truncating first could cut a secret into
 * a piece that no longer looks like one.
 */
export function quickTixRedactBoundedText(
  text: string,
  maxLength: number,
  redactText: QuickTixTextRedactor,
): string {
  const readLength = maxLength + QUICKTIX_REDACTION_LOOKAHEAD_LENGTH;
  const redacted = redactText(quickTixCleanText(text.slice(0, readLength)));
  return quickTixCleanText(redacted.slice(0, maxLength));
}

/** Redacts sensitive keys outright and scans every remaining string. */
export function quickTixRedactJsonObject(
  source: QuickTixJsonObject,
  redactText: QuickTixTextRedactor = quickTixRedactText,
): QuickTixJsonObject {
  return Object.fromEntries(
    Object.entries(source).map(([key, value]) => [
      key,
      SENSITIVE_KEY.test(key)
        ? QUICKTIX_REDACTED_VALUE
        : redactJsonValue(value, redactText),
    ]),
  );
}

function redactJsonValue(
  value: QuickTixJsonValue,
  redactText: QuickTixTextRedactor,
): QuickTixJsonValue {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactJsonValue(item, redactText));
  }
  if (typeof value === "object" && value !== null) {
    return quickTixRedactJsonObject(value, redactText);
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
