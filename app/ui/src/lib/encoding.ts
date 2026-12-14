/** Bytes per String.fromCharCode batch; stays well below engine argument-count limits. */
const CHUNK_SIZE = 0x8000;

/**
 * Base64-encode raw bytes in O(N) by converting fixed-size chunks with
 * `String.fromCharCode(...chunk)` instead of concatenating one character at a time.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE)));
  }
  return btoa(parts.join(''));
}

export function isValidPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}
