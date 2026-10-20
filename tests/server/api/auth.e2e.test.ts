import { Unauthenticated } from "@common/contracts/http/errors";
import { Me } from "@common/contracts/http/me";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { spawnAuthApi } from "../../support/auth-harness-process";
import {
  mintIdToken,
  sha256Hex,
  signInAs,
  signInBody,
  type FakeUser,
  type MintOptions,
} from "../../support/fake-provider";

const apple: FakeUser = {
  provider: "apple",
  subject: "apple-subject-1",
  email: "person@example.test",
};
// The same person at Google: the same verified email, another provider's subject.
const google: FakeUser = {
  provider: "google",
  subject: "google-subject-1",
  email: "person@example.test",
};

async function readMe(response: Response) {
  const parsed = parseResponse(Me, await response.json());
  if (parsed instanceof type.errors || "kind" in parsed)
    throw new Error("Invalid Me response");
  return parsed;
}

async function status(response: Response) {
  await response.arrayBuffer();
  return response.status;
}

test("signing in with Apple creates the user, a later sign-in reuses it, and sign-out ends the session", async () => {
  const api = await spawnAuthApi();
  try {
    expect((await api.request("/v2/me")).status).toBe(401);
    expect((await api.request("/v2/missing")).status).toBe(401);
    expect(await status(await signInAs(api.request, apple))).toBe(200);
    const me = await readMe(await api.request("/v2/me"));
    expect(me.email === apple.email).toBe(true);
    expect(me.emailVerified).toBe(true);
    const accounts = await api.control.db
      .selectFrom("account")
      .select(["providerId", "accountId", "userId"])
      .execute();
    expect(accounts).toEqual([
      { providerId: "apple", accountId: apple.subject, userId: me.userId },
    ]);
    // Another phone signs in with a fresh token of the same Apple account: the same user, no second one.
    const second = api.newSession();
    expect(await status(await signInAs(second, apple))).toBe(200);
    expect((await readMe(await second("/v2/me"))).userId).toBe(me.userId);
    expect(
      await api.control.db.selectFrom("user").select("id").execute(),
    ).toHaveLength(1);
    expect(
      (await api.control.db.selectFrom("session").select("id").execute())
        .length,
    ).toBe(2);
    expect((await api.request("/api/auth/sign-out", {})).status).toBe(200);
    const denied = await api.request("/v2/me");
    expect(denied.status).toBe(401);
    expect(parseResponse(Unauthenticated, await denied.json())).toEqual({
      kind: "unauthenticated",
    });
    expect((await second("/v2/me")).status).toBe(200);
  } finally {
    await api.cleanup();
  }
});

test("signing in with Google reuses its user, and its verified email links the other provider to the same user once", async () => {
  const api = await spawnAuthApi();
  try {
    expect(await status(await signInAs(api.request, google))).toBe(200);
    const user = (await readMe(await api.request("/v2/me"))).userId;
    // The same verified email at Apple links to the user Google created.
    const other = api.newSession();
    expect(await status(await signInAs(other, apple))).toBe(200);
    expect((await readMe(await other("/v2/me"))).userId).toBe(user);
    // Each provider again reuses its own account; no further account or user appears.
    for (const person of [apple, google, apple])
      expect(await status(await signInAs(api.newSession(), person))).toBe(200);
    expect(
      await api.control.db
        .selectFrom("account")
        .select(["providerId", "accountId"])
        .where("userId", "=", user)
        .orderBy("providerId")
        .execute(),
    ).toEqual([
      { providerId: "apple", accountId: apple.subject },
      { providerId: "google", accountId: google.subject },
    ]);
    expect(
      await api.control.db.selectFrom("user").select("id").execute(),
    ).toHaveLength(1);
    // Another person's email stays another user.
    const stranger: FakeUser = {
      provider: "google",
      subject: "google-subject-2",
      email: "stranger@example.test",
    };
    const third = api.newSession();
    expect(await status(await signInAs(third, stranger))).toBe(200);
    expect((await readMe(await third("/v2/me"))).userId === user).toBe(false);
  } finally {
    await api.cleanup();
  }
});

test("the account says which providers sign it in: one, then two once the other provider links, and never another person's", async () => {
  const api = await spawnAuthApi();
  try {
    expect(await status(await signInAs(api.request, apple))).toBe(200);
    const one = await readMe(await api.request("/v2/me"));
    expect(one.providers).toEqual(["apple"]);
    // The same verified email at Google links Google to the same user; either phone then reads both.
    const other = api.newSession();
    expect(await status(await signInAs(other, google))).toBe(200);
    const two = await readMe(await other("/v2/me"));
    expect(two.userId).toBe(one.userId);
    expect(two.providers).toEqual(["apple", "google"]);
    expect((await readMe(await api.request("/v2/me"))).providers).toEqual([
      "apple",
      "google",
    ]);
    // Renaming answers the account as it reads now, providers included.
    const renamed = await api.request("/v2/me", { name: "Aisha" }, "PATCH");
    expect(renamed.status).toBe(200);
    expect((await readMe(renamed)).providers).toEqual(["apple", "google"]);
    // A second account of one provider is listed once, and a provider the API does not sign in with is not listed.
    const stamp = new Date().toISOString();
    await api.control.db
      .insertInto("account")
      .values(
        [
          ["apple-subject-2", "apple"],
          ["person@example.test", "credential"],
        ].map(([accountId, providerId], index) => ({
          id: `extra-account-${String(index)}`,
          accountId: accountId!,
          providerId: providerId!,
          userId: one.userId,
          accessToken: null,
          refreshToken: null,
          idToken: null,
          accessTokenExpiresAt: null,
          refreshTokenExpiresAt: null,
          scope: null,
          password: null,
          createdAt: stamp,
          updatedAt: stamp,
        })),
      )
      .execute();
    expect((await readMe(await api.request("/v2/me"))).providers).toEqual([
      "apple",
      "google",
    ]);
    // Another person reads only their own.
    const stranger: FakeUser = {
      provider: "google",
      subject: "google-subject-2",
      email: "stranger@example.test",
    };
    const third = api.newSession();
    expect(await status(await signInAs(third, stranger))).toBe(200);
    expect((await readMe(await third("/v2/me"))).providers).toEqual(["google"]);
  } finally {
    await api.cleanup();
  }
});

const refusals: readonly [string, MintOptions, string][] = [
  ["a wrong audience", { audience: "someone-else.example" }, "wrong_claims"],
  ["a wrong issuer", { issuer: "https://evil.example" }, "wrong_claims"],
  ["an expired token", { lifetimeS: -60 }, "expired"],
  [
    "a token issued ten minutes ago",
    { issuedAtMs: Date.now() - 600_000 },
    "expired",
  ],
  [
    "a token dated ten minutes ahead",
    { issuedAtMs: Date.now() + 600_000 },
    "expired",
  ],
  [
    "a bad nonce",
    { claimedNonce: "another-nonce-the-app-did-not-send" },
    "nonce_mismatch",
  ],
];

for (const [name, options, code] of refusals)
  test(`sign-in refuses ${name} and creates nothing`, async () => {
    const api = await spawnAuthApi();
    try {
      const response = await signInAs(api.request, apple, options);
      expect(await status(response)).toBe(401);
      expect((await api.request("/v2/me")).status).toBe(401);
      expect(
        await api.control.db.selectFrom("user").select("id").execute(),
      ).toEqual([]);
      expect(
        api.lines.some(
          (line) =>
            line.includes('"event":"auth.id_token_refused"') &&
            line.includes(`"code":"${code}"`) &&
            line.includes('"kind":"apple"'),
        ),
      ).toBe(true);
    } finally {
      await api.cleanup();
    }
  });

test("sign-in refuses a replayed nonce, a forged signature, a token without a nonce and another provider's token", async () => {
  const api = await spawnAuthApi();
  try {
    const body = await signInBody(apple);
    expect((await api.request("/api/auth/sign-in/social", body)).status).toBe(
      200,
    );
    // The same token and nonce again, from a phone that never signed in: the nonce was used.
    const other = api.newSession();
    expect(await status(await other("/api/auth/sign-in/social", body))).toBe(
      401,
    );
    expect((await other("/v2/me")).status).toBe(401);
    // A token whose payload names another subject but keeps the signature of this one.
    const fresh = await mintIdToken(apple);
    const [header, , signature] = fresh.token.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ sub: "someone-else", aud: "x", iss: "x" }),
    ).toString("base64url");
    expect(
      await status(
        await other("/api/auth/sign-in/social", {
          provider: "apple",
          idToken: {
            token: `${header}.${forgedPayload}.${signature}`,
            nonce: fresh.nonce,
          },
        }),
      ),
    ).toBe(401);
    // A token signed for Google presented as Apple's: its audience is Google's client id.
    const wrongProvider = await mintIdToken({ ...apple, provider: "google" });
    expect(
      await status(
        await other("/api/auth/sign-in/social", {
          provider: "apple",
          idToken: {
            token: wrongProvider.token,
            nonce: wrongProvider.nonce,
          },
        }),
      ),
    ).toBe(401);
    // The library accepts a body without a nonce; the API does not.
    const bare = await mintIdToken(apple);
    expect(
      await status(
        await other("/api/auth/sign-in/social", {
          provider: "apple",
          idToken: { token: bare.token },
        }),
      ),
    ).toBe(401);
    // A client that hashes the nonce before asking the provider sends the unhashed one: accepted.
    const nonce = "a-nonce-of-more-than-sixteen-characters";
    const hashed = await mintIdToken(apple, {
      nonce,
      claimedNonce: sha256Hex(nonce),
    });
    expect(
      await status(
        await other("/api/auth/sign-in/social", {
          provider: "apple",
          idToken: { token: hashed.token, nonce },
        }),
      ),
    ).toBe(200);
    expect(
      await api.control.db.selectFrom("user").select("id").execute(),
    ).toHaveLength(1);
  } finally {
    await api.cleanup();
  }
});

test("the email and password routes and every other library route answer 404", async () => {
  const api = await spawnAuthApi();
  try {
    const email = "person@example.test";
    for (const [path, body] of [
      [
        "/api/auth/sign-up/email",
        { email, password: "x-y-z-12345", name: "N" },
      ],
      ["/api/auth/sign-in/email", { email, password: "x-y-z-12345" }],
      ["/api/auth/send-verification-email", { email }],
      ["/api/auth/request-password-reset", { email, redirectTo: "/x" }],
      ["/api/auth/reset-password", { token: "t", newPassword: "x-y-z-12345" }],
      ["/api/auth/change-password", { newPassword: "x", currentPassword: "y" }],
      ["/api/auth/link-social", { provider: "google" }],
    ] as const)
      expect(await status(await api.request(path, body))).toBe(404);
    for (const path of [
      "/api/auth/verify-email?token=t",
      "/api/auth/list-sessions",
      "/api/auth/reset-password/t",
      "/api/auth/",
    ])
      expect(await status(await api.request(path))).toBe(404);
    // What the app calls stays: the session read answers without a session.
    expect((await api.request("/api/auth/get-session")).status).toBe(200);
  } finally {
    await api.cleanup();
  }
});

test("no log line carries an email, a subject, an identity token or a nonce", async () => {
  const api = await spawnAuthApi();
  try {
    const good = await mintIdToken(apple);
    expect(
      (
        await api.request("/api/auth/sign-in/social", {
          provider: "apple",
          idToken: { token: good.token, nonce: good.nonce },
        })
      ).status,
    ).toBe(200);
    const bad = await mintIdToken(google, { audience: "wrong" });
    expect(
      await status(
        await api.request("/api/auth/sign-in/social", {
          provider: "google",
          idToken: { token: bad.token, nonce: bad.nonce },
        }),
      ),
    ).toBe(401);
    for (const secret of [
      apple.email,
      apple.subject,
      good.token,
      good.nonce,
      bad.token,
      bad.nonce,
    ])
      expect(api.lines.some((line) => line.includes(secret))).toBe(false);
  } finally {
    await api.cleanup();
  }
});
