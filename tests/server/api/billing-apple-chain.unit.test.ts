import { createAppleJwsVerifier } from "@server/api/billing/apple-chain";
import { APPLE_ROOT_CERTIFICATES } from "@server/api/billing/apple-roots";
import { describe, expect, test } from "bun:test";
import { createHash, X509Certificate } from "node:crypto";
import {
  APPLE_FIXTURE_ROOT,
  appleTransaction,
  signAppleJws,
} from "../../support/store-apple";

const NOW = 5_000_000;
const verify = createAppleJwsVerifier({
  roots: [APPLE_FIXTURE_ROOT],
  now: () => NOW,
  skewMs: 60_000,
});
const payload = appleTransaction("user-1", { signedDate: NOW - 1000 });

describe("Apple's signing certificates", () => {
  test("the built-in root is Apple Root CA - G3, by its published fingerprint", () => {
    expect(APPLE_ROOT_CERTIFICATES).toHaveLength(1);
    const root = new X509Certificate(APPLE_ROOT_CERTIFICATES[0]!);
    expect(root.subject).toContain("CN=Apple Root CA - G3");
    expect(
      createHash("sha256").update(root.raw).digest("hex").toUpperCase(),
    ).toBe("63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179");
    expect(root.verify(root.publicKey)).toBe(true);
  });
});

describe("a JWS signed by the trusted chain", () => {
  test("is verified and its payload returned", () => {
    expect(verify(signAppleJws(payload))).toEqual({
      kind: "verified",
      payload,
    });
  });

  test.each([
    [
      "a chain ending at a root nobody trusts",
      { chain: "rogue" as const },
      "untrusted_root",
    ],
    [
      "a leaf without Apple's marker extension",
      { chain: "unmarked" as const },
      "chain",
    ],
    ["another algorithm", { alg: "HS256" }, "algorithm"],
    [
      "a payload changed after signing",
      { tamper: { productId: "free" } },
      "signature",
    ],
  ] as const)("refuses %s", (_name, options, reason) => {
    expect(verify(signAppleJws(payload, options))).toEqual({
      kind: "refused",
      reason,
    });
  });

  test("refuses a token that is not a JWS, or has no usable chain", () => {
    expect(verify("not-a-jws")).toEqual({
      kind: "refused",
      reason: "malformed",
    });
    expect(verify("a.b.c")).toEqual({ kind: "refused", reason: "malformed" });
    const noChain = `${Buffer.from('{"alg":"ES256"}').toString("base64url")}.${Buffer.from("{}").toString("base64url")}.AAAA`;
    expect(verify(noChain)).toEqual({ kind: "refused", reason: "chain" });
    const garbageChain = `${Buffer.from('{"alg":"ES256","x5c":["AAAA","AAAA","AAAA"]}').toString("base64url")}.${Buffer.from("{}").toString("base64url")}.AAAA`;
    expect(verify(garbageChain)).toEqual({ kind: "refused", reason: "chain" });
  });

  test("refuses a payload signed in the future", () => {
    const future = appleTransaction("user-1", { signedDate: NOW + 120_000 });
    expect(verify(signAppleJws(future))).toEqual({
      kind: "refused",
      reason: "future_date",
    });
  });

  test("checks the certificates at the time of signing, so a date before they were valid is refused", () => {
    const old = appleTransaction("user-1", { signedDate: -2_000_000_000_000 });
    expect(verify(signAppleJws(old))).toEqual({
      kind: "refused",
      reason: "expired_certificate",
    });
  });
});
