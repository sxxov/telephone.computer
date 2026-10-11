import type { Clock } from "@server/common/platform/clock";
import { type } from "arktype";
import { createHmac, timingSafeEqual } from "node:crypto";
import { JobToken } from "./kinds";
import {
  CAPABILITY_SECRET_MIN_LENGTH,
  CAPABILITY_TOKEN_MAX_LENGTH,
} from "./limits";

const Claims = type({
  "+": "reject",
  jobId: JobToken,
  machineId: JobToken,
  expiresAt: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
});
const Verification = type({
  "+": "reject",
  token: type("string")
    .atMostLength(CAPABILITY_TOKEN_MAX_LENGTH)
    .matching(/^[0-9]+\.[0-9a-f]{64}$/)
    .narrow((value) => !/[\r\n]/.test(value)),
  jobId: JobToken,
  machineId: JobToken,
});

/** @public Pre-consumer capability port; remove annotation at P2-01. */
export function createCapability(secret: string, clock: Clock) {
  if (secret.length < CAPABILITY_SECRET_MIN_LENGTH || /[\r\n]/.test(secret))
    throw new Error("Invalid job capability secret");

  function mac(jobId: string, machineId: string, expiresAt: number) {
    return createHmac("sha256", secret)
      .update(
        JSON.stringify([
          "telephone.computer.job.v1",
          jobId,
          machineId,
          expiresAt,
        ]),
      )
      .digest("hex");
  }
  return {
    mint(input: r<typeof Claims.infer>) {
      const claims = Claims.assert(input);
      if (claims.expiresAt <= clock.now())
        throw new Error("Job capability expiry must be in the future");
      return `${claims.expiresAt}.${mac(claims.jobId, claims.machineId, claims.expiresAt)}`;
    },
    verify(input: unknown): boolean {
      const parsed = Verification(input);
      if (parsed instanceof type.errors) return false;
      const separator = parsed.token.indexOf(".");
      const expiryText = parsed.token.slice(0, separator);
      const expiresAt = Number(expiryText);
      if (
        !Number.isSafeInteger(expiresAt) ||
        String(expiresAt) !== expiryText ||
        expiresAt <= clock.now()
      )
        return false;
      const supplied = Buffer.from(parsed.token.slice(separator + 1), "hex");
      const expected = Buffer.from(
        mac(parsed.jobId, parsed.machineId, expiresAt),
        "hex",
      );
      return (
        supplied.length === expected.length &&
        timingSafeEqual(supplied, expected)
      );
    },
  };
}
