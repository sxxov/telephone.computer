// The app's URL scheme (`scheme` in app.config.ts): a Space invite link opens the app on a phone that has it.
const SCHEME = "telephone-computer";

/** The bytes in a link's token: 32, as the server makes them (43 base64url characters). */
const TOKEN_BYTES = 32;
const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The link that carries a Space invite token. */
function inviteLinkUrl(token: string): string {
  return `${SCHEME}://join/${token}`;
}

/** What the share sheet sends: a line saying who invites to what, and the link. */
export function inviteMessage(spaceName: string, token: string): string {
  return `Join “${spaceName}” on telephone.computer: ${inviteLinkUrl(token)}`;
}

/**
 * A new invite link's token, made on the phone from the system's secure random bytes (`expo-crypto`) so a new
 * Space's link can be shared before the Space exists (C137); the Space is made with it (`CreateInviteLink`).
 */
export function newInviteToken(
  randomBytes: (count: number) => r<Uint8Array>,
): string {
  const bytes = randomBytes(TOKEN_BYTES);
  let bits = 0;
  let value = 0;
  let token = "";
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      token += ALPHABET[(value >> bits) & 63];
    }
  }
  if (bits > 0) token += ALPHABET[(value << (6 - bits)) & 63];
  return token;
}
