import {
  QUICKTIX_HEX_BYTE_WIDTH,
  QUICKTIX_HEX_RADIX,
  QUICKTIX_UUID_BYTE_LENGTH,
  QUICKTIX_UUID_VARIANT_BITS,
  QUICKTIX_UUID_VARIANT_BYTE_INDEX,
  QUICKTIX_UUID_VARIANT_MASK,
  QUICKTIX_UUID_VERSION_BITS,
  QUICKTIX_UUID_VERSION_BYTE_INDEX,
  QUICKTIX_UUID_VERSION_MASK,
} from "./quickTixConstants";

const UUID_GROUPS = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/;

/** Creates a random version 4 UUID. */
export function quickTixCreateIdentifier(): string {
  // Browsers only expose randomUUID on HTTPS and localhost.
  if ("randomUUID" in globalThis.crypto) {
    return globalThis.crypto.randomUUID();
  }
  return createIdentifierFromRandomBytes();
}

function createIdentifierFromRandomBytes(): string {
  const bytes = globalThis.crypto.getRandomValues(
    new Uint8Array(QUICKTIX_UUID_BYTE_LENGTH),
  );
  const hex = Array.from(bytes, (byte, index) =>
    applyUuidBits(byte, index)
      .toString(QUICKTIX_HEX_RADIX)
      .padStart(QUICKTIX_HEX_BYTE_WIDTH, "0"),
  ).join("");
  return hex.replace(UUID_GROUPS, "$1-$2-$3-$4-$5");
}

function applyUuidBits(byte: number, index: number): number {
  if (index === QUICKTIX_UUID_VERSION_BYTE_INDEX) {
    return (byte & QUICKTIX_UUID_VERSION_MASK) | QUICKTIX_UUID_VERSION_BITS;
  }
  if (index === QUICKTIX_UUID_VARIANT_BYTE_INDEX) {
    return (byte & QUICKTIX_UUID_VARIANT_MASK) | QUICKTIX_UUID_VARIANT_BITS;
  }
  return byte;
}
