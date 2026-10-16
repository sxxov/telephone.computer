const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The nonce's entropy (limits.ts, AUTH_NONCE_MIN_LENGTH): 32 random bytes, 43 base64url characters. */
const NONCE_BYTES = 32;

/** Base64url without padding, so the nonce is one URL-safe token for either provider. */
function base64Url(bytes: ArrayLike<number>): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const left = bytes.length - index;
    const group =
      ((bytes[index] ?? 0) << 16) |
      ((bytes[index + 1] ?? 0) << 8) |
      (bytes[index + 2] ?? 0);
    text += ALPHABET.charAt((group >> 18) & 63);
    text += ALPHABET.charAt((group >> 12) & 63);
    if (left > 1) text += ALPHABET.charAt((group >> 6) & 63);
    if (left > 2) text += ALPHABET.charAt(group & 63);
  }
  return text;
}

/**
 * A fresh sign-in nonce: the app creates one per attempt, asks the provider to
 * put it in the identity token, and sends the same string to the API next to
 * the token. The API accepts each nonce once (C126).
 */
export function createNonce(randomBytes: (length: number) => Uint8Array) {
  const bytes = randomBytes(NONCE_BYTES);
  if (bytes.length !== NONCE_BYTES)
    throw new Error("The random source returned the wrong number of bytes");
  return base64Url(bytes);
}
