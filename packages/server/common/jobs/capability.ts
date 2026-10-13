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
const Token = type("string")
  .atMostLength(CAPABILITY_TOKEN_MAX_LENGTH)
  .matching(/^[A-Za-z0-9_.:/-]+\.[0-9]+\.[0-9a-f]{64}$/)
  .narrow((value) => !/[\r\n]/.test(value));
const Verification = type({
  "+": "reject",
  token: Token,
  jobId: JobToken,
  machineId: JobToken,
});
const Authentication = type({ "+": "reject", token: Token, jobId: JobToken });

/** Splits `<machine id>.<expiry>.<mac>` from the right: machine ids may contain dots. */
function parts(token: string) {
  const macAt = token.lastIndexOf(".");
  const expiryAt = token.lastIndexOf(".", macAt - 1);
  const machineId = token.slice(0, expiryAt);
  const expiryText = token.slice(expiryAt + 1, macAt);
  const expiresAt = Number(expiryText);
  if (
    expiryAt < 1 ||
    !JobToken.allows(machineId) ||
    !Number.isSafeInteger(expiresAt) ||
    String(expiresAt) !== expiryText
  )
    return undefined;
  return { machineId, expiresAt, mac: token.slice(macAt + 1) };
}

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
  function authenticate(input: unknown): string | null {
    const parsed = Authentication(input);
    if (parsed instanceof type.errors) return null;
    const token = parts(parsed.token);
    if (token === undefined || token.expiresAt <= clock.now()) return null;
    const supplied = Buffer.from(token.mac, "hex");
    const expected = Buffer.from(
      mac(parsed.jobId, token.machineId, token.expiresAt),
      "hex",
    );
    return supplied.length === expected.length &&
      timingSafeEqual(supplied, expected)
      ? token.machineId
      : null;
  }
  return {
    /** The token names its machine in clear, so a worker needs no other identity. */
    mint(input: r<typeof Claims.infer>) {
      const claims = Claims.assert(input);
      if (claims.expiresAt <= clock.now())
        throw new Error("Job capability expiry must be in the future");
      return `${claims.machineId}.${claims.expiresAt}.${mac(claims.jobId, claims.machineId, claims.expiresAt)}`;
    },
    /** The machine id the capability was minted for, or null when it is invalid or expired. */
    authenticate,
    /** The machine a well-formed token names, unverified: where to look for the job it was minted for. */
    machineOf(token: unknown): string | null {
      const parsed = Token(token);
      if (parsed instanceof type.errors) return null;
      return parts(parsed)?.machineId ?? null;
    },
    verify(input: unknown): boolean {
      const parsed = Verification(input);
      if (parsed instanceof type.errors) return false;
      return (
        authenticate({ token: parsed.token, jobId: parsed.jobId }) ===
        parsed.machineId
      );
    },
  };
}
