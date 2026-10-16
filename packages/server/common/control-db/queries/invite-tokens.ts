import { createHash, randomBytes } from "node:crypto";

/** A new opaque invitation token: 32 random bytes, 43 base64url characters. */
export function newInviteToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What the database keeps of a token: its SHA-256, so a stored row cannot be used to join. */
export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
