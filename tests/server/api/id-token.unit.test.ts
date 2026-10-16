import {
  createIdTokenVerifier,
  type IdTokenAudiences,
  type IdTokenKeys,
} from "@server/api/auth/id-token";
import { createLogger } from "@server/common/platform/logger";
import { generateKeyPair, SignJWT } from "jose";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import {
  FAKE_ID_TOKENS,
  mintIdToken,
  sha256Hex,
  type FakeUser,
  type MintOptions,
} from "../../support/fake-provider";

const SIGNED_AT = 1_700_000_000_000;
const apple: FakeUser = {
  provider: "apple",
  subject: "apple-subject",
  email: "person@example.test",
};
const google: FakeUser = { ...apple, provider: "google", subject: "g-subject" };
const audiences: IdTokenAudiences = {
  apple: ["computer.telephone.messenger"],
  google: ["synthetic-google-client.apps.googleusercontent.com"],
};

// The provider's clock is the verifier's own, set by hand: tokens are minted at SIGNED_AT.
function makeVerifier(
  overrides: Partial<{
    keys: IdTokenKeys;
    audiences: IdTokenAudiences;
    takeNonce: (nonce: string) => Promise<boolean>;
  }> = {},
) {
  const clock = createManualClock(SIGNED_AT);
  const lines: string[] = [];
  const taken: string[] = [];
  const verifier = createIdTokenVerifier({
    source: { keys: overrides.keys ?? FAKE_ID_TOKENS.keys, clock },
    audiences: overrides.audiences ?? audiences,
    takeNonce:
      overrides.takeNonce ??
      ((nonce: string) => {
        taken.push(nonce);
        return Promise.resolve(true);
      }),
    logger: createLogger({
      service: "test",
      strict: true,
      sink: (line) => lines.push(line),
    }),
  });
  const verify = async (
    user: r<FakeUser>,
    options: r<MintOptions> = {},
    reuse?: r<{ token: string; nonce: string }>,
  ) => {
    const minted =
      reuse ?? (await mintIdToken(user, { issuedAtMs: SIGNED_AT, ...options }));
    return {
      minted,
      result: await verifier.verify(
        user.provider,
        minted.token,
        minted.nonce,
        new AbortController().signal,
      ),
    };
  };
  return { clock, lines, taken, verify, verifier };
}

test("a token of the configured audience and issuer verifies to its subject and takes its nonce once", async () => {
  const { verify, taken } = makeVerifier();
  const apples = await verify(apple);
  expect(apples.result).toEqual({ kind: "verified", subject: apple.subject });
  expect(taken).toEqual([apples.minted.nonce]);
  expect((await verify(google)).result).toEqual({
    kind: "verified",
    subject: google.subject,
  });
});

test("any of several client ids is an accepted audience, and Google's two issuer spellings both are", async () => {
  const { verify } = makeVerifier({
    audiences: {
      ...audiences,
      google: ["web-client", ...audiences.google, "ios-client"],
    },
  });
  for (const issuer of ["https://accounts.google.com", "accounts.google.com"])
    expect(
      (await verify(google, { issuer, audience: "ios-client" })).result.kind,
    ).toBe("verified");
  expect((await verify(google, { audience: "another-client" })).result).toEqual(
    { kind: "refused", reason: "wrong_claims" },
  );
});

test("the token's age is checked against five minutes and thirty seconds of skew on the injected clock", async () => {
  const { verify, clock } = makeVerifier();
  const minted = await mintIdToken(apple, { issuedAtMs: SIGNED_AT });
  const at = async (offsetMs: number) => {
    clock.set(SIGNED_AT + offsetMs);
    return (await verify(apple, {}, minted)).result.kind;
  };
  expect(await at(0)).toBe("verified");
  expect(await at(330_000)).toBe("verified");
  expect(await at(331_000)).toBe("refused");
  // An hour-long token is also refused once it has expired.
  clock.set(SIGNED_AT);
  const brief = await mintIdToken(apple, {
    issuedAtMs: SIGNED_AT,
    lifetimeS: 10,
  });
  clock.set(SIGNED_AT + 41_000);
  expect((await verify(apple, {}, brief)).result).toEqual({
    kind: "refused",
    reason: "expired",
  });
  // A token dated ahead is refused beyond the skew.
  clock.set(SIGNED_AT);
  expect(
    (await verify(apple, { issuedAtMs: SIGNED_AT + 31_000 })).result,
  ).toEqual({ kind: "refused", reason: "expired" });
  expect(
    (await verify(apple, { issuedAtMs: SIGNED_AT + 29_000 })).result.kind,
  ).toBe("verified");
});

test("only an RS256 token signed by a key in the provider's set is accepted", async () => {
  const { verify, taken } = makeVerifier();
  const claims = { nonce: "n".repeat(20), email: "person@example.test" };
  const sign = (alg: string, kid: string, key: () => CryptoKey | Uint8Array) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg, kid })
      .setIssuer("https://appleid.apple.com")
      .setAudience(audiences.apple[0]!)
      .setSubject("someone")
      .setIssuedAt(Math.floor(SIGNED_AT / 1000))
      .setExpirationTime(Math.floor(SIGNED_AT / 1000) + 3600)
      .sign(key());
  const foreign = await generateKeyPair("RS256");
  const unsecured = [
    Buffer.from('{"alg":"none"}').toString("base64url"),
    Buffer.from(
      JSON.stringify({
        ...claims,
        iss: "https://appleid.apple.com",
        aud: audiences.apple[0],
        sub: "someone",
        iat: SIGNED_AT / 1000,
        exp: SIGNED_AT / 1000 + 3600,
      }),
    ).toString("base64url"),
    "",
  ].join(".");
  const tokens = [
    // A key the provider does not publish, under the key id it does publish, and under another.
    await sign("RS256", "synthetic-provider-key", () => foreign.privateKey),
    await sign("RS256", "another-key", () => foreign.privateKey),
    // A symmetric algorithm, which would let anyone with the public key sign; an unsecured token; junk.
    await sign("HS256", "synthetic-provider-key", () =>
      new TextEncoder().encode("a-shared-secret-of-enough-length-00"),
    ),
    unsecured,
    "not-a-jwt",
    "a.b.c",
    "",
  ];
  for (const token of tokens)
    expect(
      (await verify(apple, {}, { token, nonce: claims.nonce })).result,
    ).toEqual({ kind: "refused", reason: "invalid_token" });
  expect(taken).toEqual([]);
});

test("the nonce must match the one sent, as sent or hashed, and a reused nonce is refused", async () => {
  const used = new Set<string>();
  const { verify, taken } = makeVerifier({
    takeNonce: (nonce) => {
      if (used.has(nonce)) return Promise.resolve(false);
      used.add(nonce);
      return Promise.resolve(true);
    },
  });
  const mismatch = await verify(apple, { claimedNonce: "another-nonce-0123" });
  expect(mismatch.result).toEqual({
    kind: "refused",
    reason: "nonce_mismatch",
  });
  expect(used.size).toBe(0);
  const nonce = "a-nonce-of-more-than-sixteen-chars";
  const hashed = await verify(apple, { nonce, claimedNonce: sha256Hex(nonce) });
  expect(hashed.result.kind).toBe("verified");
  const again = await verify(apple, {}, hashed.minted);
  expect(again.result).toEqual({ kind: "refused", reason: "nonce_reused" });
  expect(taken).toEqual([]);
  expect([...used]).toEqual([nonce]);
});

test("a provider with no client id is off, and nothing is verified for it", async () => {
  const { verify, taken } = makeVerifier({
    audiences: { apple: [], google: audiences.google },
  });
  expect((await verify(apple)).result).toEqual({
    kind: "refused",
    reason: "provider_off",
  });
  expect((await verify(google)).result.kind).toBe("verified");
  expect(taken).toHaveLength(1);
});

test("an unreachable key set or nonce record is a failure, not a refusal", async () => {
  const down = () => Promise.reject(new TypeError("fetch failed"));
  const keys: IdTokenKeys = { apple: down, google: down };
  await expect(makeVerifier({ keys }).verify(apple)).rejects.toThrow(
    "fetch failed",
  );
  const broken = makeVerifier({
    takeNonce: () => Promise.reject(new Error("database is down")),
  });
  await expect(broken.verify(apple)).rejects.toThrow("database is down");
});

test("a refusal logs the provider and the reason, and never the token, the nonce or the subject", async () => {
  const { verify, lines } = makeVerifier();
  const bad = await verify(apple, { audience: "wrong" });
  const nonce = await verify(google, { claimedNonce: "another-nonce-0123" });
  expect(lines).toHaveLength(2);
  expect(JSON.parse(lines[0]!)).toMatchObject({
    event: "auth.id_token_refused",
    kind: "apple",
    code: "wrong_claims",
  });
  expect(JSON.parse(lines[1]!)).toMatchObject({
    kind: "google",
    code: "nonce_mismatch",
  });
  for (const secret of [
    bad.minted.token,
    bad.minted.nonce,
    nonce.minted.nonce,
    apple.subject,
    apple.email,
  ])
    expect(lines.join("")).not.toContain(secret);
});
