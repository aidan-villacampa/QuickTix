import {
  TIXFIX_HEX_BYTE_WIDTH,
  TIXFIX_HEX_RADIX,
  TIXFIX_UUID_BYTE_LENGTH,
  TIXFIX_UUID_VARIANT_BITS,
  TIXFIX_UUID_VARIANT_BYTE_INDEX,
  TIXFIX_UUID_VARIANT_MASK,
  TIXFIX_UUID_VERSION_BITS,
  TIXFIX_UUID_VERSION_BYTE_INDEX,
  TIXFIX_UUID_VERSION_MASK,
} from "./tixFixConstants";

const UUID_GROUPS = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/;

/** Creates a random version 4 UUID. */
export function tixFixCreateIdentifier(): string {
  // Browsers only expose randomUUID on HTTPS and localhost.
  if ("randomUUID" in globalThis.crypto) {
    return globalThis.crypto.randomUUID();
  }
  return createIdentifierFromRandomBytes();
}

function createIdentifierFromRandomBytes(): string {
  const bytes = globalThis.crypto.getRandomValues(
    new Uint8Array(TIXFIX_UUID_BYTE_LENGTH),
  );
  const hex = Array.from(bytes, (byte, index) =>
    applyUuidBits(byte, index)
      .toString(TIXFIX_HEX_RADIX)
      .padStart(TIXFIX_HEX_BYTE_WIDTH, "0"),
  ).join("");
  return hex.replace(UUID_GROUPS, "$1-$2-$3-$4-$5");
}

function applyUuidBits(byte: number, index: number): number {
  if (index === TIXFIX_UUID_VERSION_BYTE_INDEX) {
    return (byte & TIXFIX_UUID_VERSION_MASK) | TIXFIX_UUID_VERSION_BITS;
  }
  if (index === TIXFIX_UUID_VARIANT_BYTE_INDEX) {
    return (byte & TIXFIX_UUID_VARIANT_MASK) | TIXFIX_UUID_VARIANT_BITS;
  }
  return byte;
}
