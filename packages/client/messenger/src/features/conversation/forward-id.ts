import * as Crypto from "expo-crypto";

/** A new command id for one forward: the send's own, so a retry is the same send. */
export function forwardCommandId(): string {
  return Crypto.randomUUID();
}
