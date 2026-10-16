import { afterAll, expect, test } from "bun:test";
import { SignInSocial } from "@common/contracts/http/auth";
import { ArkErrors } from "arktype";
import { decodeJwt } from "jose";
import {
  createE2eSignIn,
  parseE2eOrigin,
} from "../../../packages/client/messenger/src/auth/e2e-sign-in";
import { signInWithProvider } from "../../../packages/client/messenger/src/features/account/sign-in";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";
import { serveFakeSignIn, type FakeUser } from "../../support/fake-provider";
import { scriptedClient } from "./api.support";

// The sign-in of an end-to-end build (UI-10): the app takes the provider's token from the local stack and signs
// in through the real endpoint. Here the stack's token server is the real one (tests/support/fake-provider.ts)
// and the API is scripted, so the request the app posts is what is checked.

const USERS: Record<"apple" | "google", FakeUser> = {
  apple: {
    provider: "apple",
    subject: "e2e-apple-subject",
    email: "e2e-apple@telephone.test",
  },
  google: {
    provider: "google",
    subject: "e2e-google-subject",
    email: "e2e-google@telephone.test",
  },
};

const stack = serveFakeSignIn(USERS, 0);
const ORIGIN = `http://127.0.0.1:${String(stack.port)}`;
afterAll(() => stack.stop());

test("the app signs in with the token the stack hands out for the provider's user, and posts it with its nonce", async () => {
  const signIn = createE2eSignIn(ORIGIN, (url: string) => fetch(url));
  const { client, sent } = scriptedClient(() => new Response("{}"));
  const outcome = await signInWithProvider(client, "google", signIn);
  expect(outcome).toEqual({ kind: "done" });
  expect(sent).toHaveLength(1);
  const body: unknown = JSON.parse(sent[0]?.body ?? "");
  // A request the API's strict schema accepts.
  const request = SignInSocial(body);
  expect(request instanceof ArkErrors).toBe(false);
  const { provider, idToken } = SignInSocial.assert(body);
  expect(provider).toBe("google");
  // The token is the provider's: its user, the client id the API expects, and the nonce posted next to it.
  const claims = decodeJwt(idToken.token);
  expect(claims.sub).toBe("e2e-google-subject");
  expect(claims.iss).toBe("https://accounts.google.com");
  expect(claims.aud).toBe(AUTH_TEST_ENV.GOOGLE_CLIENT_IDS);
  expect(claims.nonce).toBe(idToken.nonce);
});

test("Apple's button gets Apple's user, and every attempt a new nonce", async () => {
  const signIn = createE2eSignIn(ORIGIN, (url: string) => fetch(url));
  const first = await signIn("apple");
  const second = await signIn("apple");
  if (first.kind !== "token" || second.kind !== "token")
    throw new Error("expected tokens");
  expect(decodeJwt(first.token).sub).toBe("e2e-apple-subject");
  expect(first.nonce).not.toBe(second.nonce);
});

test("the stack answers only the token request", async () => {
  for (const path of ["/", "/sign-in-token", "/sign-in-token?provider=github"])
    expect((await fetch(`${ORIGIN}${path}`)).status).toBe(404);
  const post = await fetch(`${ORIGIN}/sign-in-token?provider=google`, {
    method: "POST",
  });
  expect(post.status).toBe(404);
});

test("a stack that is down or sends no usable token is an error the build shows, not a sign-in", async () => {
  await expect(
    createE2eSignIn(
      ORIGIN,
      async () => new Response("no", { status: 503 }),
    )("google"),
  ).rejects.toThrow("answered 503");
  await expect(
    createE2eSignIn(
      ORIGIN,
      async () => new Response(JSON.stringify({ token: "x" })),
    )("google"),
  ).rejects.toThrow("unusable token");
});

test("only this machine's http origin is accepted for the stack", () => {
  expect(parseE2eOrigin("http://127.0.0.1:8789")).toBe("http://127.0.0.1:8789");
  expect(parseE2eOrigin("http://localhost:8789/")).toBe(
    "http://localhost:8789",
  );
  for (const bad of [
    undefined,
    "",
    "https://127.0.0.1:8789",
    "http://example.test:8789",
    "http://127.0.0.1:8789/sign-in",
  ])
    expect(() => parseE2eOrigin(bad)).toThrow();
});
