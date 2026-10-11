import { randomBytes } from "node:crypto";

const randomMask = (1n << 74n) - 1n;
const tailMask = (1n << 62n) - 1n;
let lastMs = -1;
let sequence = 0n;

export function uuidv7(): string {
  const now = Date.now();
  if (now > lastMs) {
    lastMs = now;
    sequence = BigInt(`0x${randomBytes(10).toString("hex")}`) & randomMask;
  } else {
    // Keep ids ordered within a millisecond and across a clock adjustment.
    sequence++;
    if (sequence > randomMask) {
      lastMs++;
      sequence = 0n;
    }
  }
  const value =
    (BigInt(lastMs) << 80n) |
    (7n << 76n) |
    ((sequence >> 62n) << 64n) |
    (2n << 62n) |
    (sequence & tailMask);
  const hex = value.toString(16).padStart(32, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
