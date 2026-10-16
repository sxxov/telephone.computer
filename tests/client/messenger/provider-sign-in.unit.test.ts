import { expect, test } from "bun:test";
import { SignInSocial } from "@common/contracts/http/auth";
import {
  AUTH_NONCE_MAX_LENGTH,
  AUTH_NONCE_MIN_LENGTH,
} from "@common/contracts/limits";
import { ArkErrors } from "arktype";
import { createNonce } from "../../../packages/client/messenger/src/auth/nonce";
import {
  createNativeSignIn,
  type AppleLibrary,
  type GoogleClientIds,
  type GoogleLibrary,
  type NativeSignIn,
} from "../../../packages/client/messenger/src/auth/providers";
import { failureText } from "../../../packages/client/messenger/src/features/account/messages";
import { signInWithProvider } from "../../../packages/client/messenger/src/features/account/sign-in";
import { ORIGIN, scriptedClient } from "./api.support";

// Native sign-in with Apple and Google (C126): the nonce, the glue around the two native libraries
// (faked here) and the request the app posts. The real libraries need a development build.

const FIXED_BYTES = Uint8Array.from(
  { length: 32 },
  (_, index) => index * 8 + 3,
);
const NONCE = Buffer.from(FIXED_BYTES).toString("base64url");
const ids: GoogleClientIds = {
  webClientId: "web-client.apps.googleusercontent.com",
  iosClientId: "ios-client.apps.googleusercontent.com",
};

/** An error as the native libraries throw it: an Error carrying a `code`. */
function coded(code: string): Error {
  return Object.assign(new Error(`native ${code}`), { code });
}

/** Counts up from 1, so each call to the random source answers different bytes. */
function countingBytes() {
  let call = 0;
  return (length: number) => {
    call += 1;
    return Uint8Array.from({ length }, (_, index) => (call * 31 + index) % 256);
  };
}

test("a nonce is 32 random bytes in base64url, new for every attempt", () => {
  const nonce = createNonce(() => FIXED_BYTES);
  // The same encoding as Node's, without padding.
  expect(nonce).toBe(NONCE);
  expect(nonce).toHaveLength(43);
  expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(nonce.length).toBeGreaterThanOrEqual(AUTH_NONCE_MIN_LENGTH);
  expect(nonce.length).toBeLessThanOrEqual(AUTH_NONCE_MAX_LENGTH);
  // Bytes that need the url-safe characters, and the high bit.
  const edge = Uint8Array.from({ length: 32 }, (_, index) => 0xfb - index);
  expect(createNonce(() => edge)).toBe(Buffer.from(edge).toString("base64url"));
  const random = countingBytes();
  const seen = new Set(Array.from({ length: 50 }, () => createNonce(random)));
  expect(seen.size).toBe(50);
});

test("a random source that answers the wrong length is an error, not a short nonce", () => {
  expect(() => createNonce(() => new Uint8Array(16))).toThrow(
    "wrong number of bytes",
  );
});

type AppleAnswer = Awaited<ReturnType<AppleLibrary["signInAsync"]>>;

function fakeApple(answer: () => Promise<AppleAnswer>) {
  const requests: { nonce: string }[] = [];
  const apple: AppleLibrary = {
    signInAsync: (options) => {
      requests.push({ nonce: options.nonce });
      return answer();
    },
  };
  return { apple, requests };
}

type GoogleAnswer = Awaited<ReturnType<GoogleLibrary["signIn"]>>;

function fakeGoogle(answer: () => Promise<GoogleAnswer>) {
  const requests: Parameters<GoogleLibrary["signIn"]>[0][] = [];
  const google: GoogleLibrary = {
    signIn: (params) => {
      requests.push(params);
      return answer();
    },
  };
  return { google, requests };
}

const unusedApple = fakeApple(async () => {
  throw new Error("Apple was not expected");
}).apple;
const unusedGoogle = fakeGoogle(async () => {
  throw new Error("Google was not expected");
}).google;

/** The app's native sign-in over fake libraries and a fixed random source. */
function nativeWith(
  libraries: r<{
    apple?: AppleLibrary;
    google?: GoogleLibrary;
    ids?: GoogleClientIds | null;
  }>,
): NativeSignIn {
  return createNativeSignIn({
    randomBytes: () => FIXED_BYTES,
    apple: libraries.apple ?? unusedApple,
    google: libraries.google ?? unusedGoogle,
    googleClientIds: libraries.ids === undefined ? ids : libraries.ids,
  });
}

test("Sign in with Apple asks for the nonce and answers the identity token with it", async () => {
  const { apple, requests } = fakeApple(async () => ({
    identityToken: "synthetic.apple.token",
  }));
  expect(await nativeWith({ apple })("apple")).toEqual({
    kind: "token",
    token: "synthetic.apple.token",
    nonce: NONCE,
  });
  expect(requests).toEqual([{ nonce: NONCE }]);
});

test("a cancelled or unsupported Apple prompt is an answer, any other error is thrown", async () => {
  const cancelled = fakeApple(async () => {
    throw coded("ERR_REQUEST_CANCELED");
  });
  expect(await nativeWith({ apple: cancelled.apple })("apple")).toEqual({
    kind: "cancelled",
  });
  const unsupported = fakeApple(async () => {
    throw coded("ERR_UNAVAILABLE");
  });
  expect(await nativeWith({ apple: unsupported.apple })("apple")).toEqual({
    kind: "unavailable",
  });
  for (const failure of [
    coded("ERR_REQUEST_FAILED"),
    new Error("no code at all"),
    new TypeError("not an object with a code"),
  ]) {
    const failing = fakeApple(async () => {
      throw failure;
    });
    await expect(nativeWith({ apple: failing.apple })("apple")).rejects.toBe(
      failure,
    );
  }
  const empty = fakeApple(async () => ({ identityToken: null }));
  await expect(nativeWith({ apple: empty.apple })("apple")).rejects.toThrow(
    "no identity token",
  );
});

test("Sign in with Google passes the client ids and the nonce, and answers the identity token", async () => {
  const { google, requests } = fakeGoogle(async () => ({
    type: "success",
    data: { idToken: "synthetic.google.token" },
  }));
  expect(await nativeWith({ google })("google")).toEqual({
    kind: "token",
    token: "synthetic.google.token",
    nonce: NONCE,
  });
  expect(requests).toEqual([{ ...ids, nonce: NONCE }]);
});

test("a cancelled Google prompt, a phone without Play Services and a build without client ids are answers", async () => {
  const dismissed = fakeGoogle(async () => ({ type: "cancelled", data: null }));
  expect(await nativeWith({ google: dismissed.google })("google")).toEqual({
    kind: "cancelled",
  });
  const thrownCancel = fakeGoogle(async () => {
    throw coded("SIGN_IN_CANCELLED");
  });
  expect(await nativeWith({ google: thrownCancel.google })("google")).toEqual({
    kind: "cancelled",
  });
  const noAccount = fakeGoogle(async () => ({
    type: "noSavedCredentialFound",
    data: null,
  }));
  expect(await nativeWith({ google: noAccount.google })("google")).toEqual({
    kind: "unavailable",
  });
  const noServices = fakeGoogle(async () => {
    throw coded("PLAY_SERVICES_NOT_AVAILABLE");
  });
  expect(await nativeWith({ google: noServices.google })("google")).toEqual({
    kind: "unavailable",
  });
  // Not set up for Google: the library is never called.
  const unconfigured = fakeGoogle(async () => ({
    type: "success",
    data: { idToken: "never" },
  }));
  expect(
    await nativeWith({ google: unconfigured.google, ids: null })("google"),
  ).toEqual({ kind: "unavailable" });
  expect(unconfigured.requests).toEqual([]);
});

test("any other Google error, and a success without a token, are thrown", async () => {
  for (const failure of [
    coded("DEVELOPER_ERROR"),
    coded("ONE_TAP_START_FAILED"),
    new Error("no code at all"),
  ]) {
    const failing = fakeGoogle(async () => {
      throw failure;
    });
    await expect(nativeWith({ google: failing.google })("google")).rejects.toBe(
      failure,
    );
  }
  for (const data of [null, { idToken: "" }]) {
    const empty = fakeGoogle(async () => ({ type: "success", data }));
    await expect(
      nativeWith({ google: empty.google })("google"),
    ).rejects.toThrow("no identity token");
  }
});

test("each attempt asks its own provider with a fresh nonce that comes back with the token", async () => {
  const apple = fakeApple(async () => ({ identityToken: "apple.token" }));
  const google = fakeGoogle(async () => ({
    type: "success",
    data: { idToken: "google.token" },
  }));
  const signIn = createNativeSignIn({
    randomBytes: countingBytes(),
    apple: apple.apple,
    google: google.google,
    googleClientIds: ids,
  });
  const first = await signIn("apple");
  const second = await signIn("apple");
  const third = await signIn("google");
  // What the provider was asked to put in the token is what the API gets next to it.
  const nonceOf = (result: r<Awaited<ReturnType<NativeSignIn>>>) =>
    result.kind === "token" ? result.nonce : null;
  expect([first, second].map(nonceOf)).toEqual(
    apple.requests.map((request) => request.nonce),
  );
  expect(nonceOf(third)).toBe(google.requests[0]?.nonce ?? null);
  const nonces = [...apple.requests, ...google.requests].map(
    (request) => request.nonce,
  );
  expect(new Set(nonces).size).toBe(3);
  for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(google.requests[0]).toMatchObject(ids);
});

function answering(answer: r<Awaited<ReturnType<NativeSignIn>>>): NativeSignIn {
  return async () => answer;
}

const SESSION =
  "better-auth.session_token=synthetic.session; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax";

test("the sign-in posts the provider and the token with its nonce, and keeps the session cookie", async () => {
  const { client, sent, cookies } = scriptedClient(
    () =>
      new Response(JSON.stringify({ redirect: false }), {
        status: 200,
        headers: { "set-cookie": SESSION },
      }),
  );
  const signIn = answering({
    kind: "token",
    token: "synthetic.google.token",
    nonce: NONCE,
  });
  expect(await signInWithProvider(client, "google", signIn)).toEqual({
    kind: "done",
  });
  expect(sent).toHaveLength(1);
  expect(sent[0]?.url).toBe(`${ORIGIN}/api/auth/sign-in/social`);
  expect(sent[0]?.method).toBe("POST");
  const body: unknown = JSON.parse(sent[0]?.body ?? "null");
  expect(body).toEqual({
    provider: "google",
    idToken: { token: "synthetic.google.token", nonce: NONCE },
  });
  // The contract the API checks it against, which is strict.
  expect(SignInSocial(body)).not.toBeInstanceOf(ArkErrors);
  expect(await cookies.header()).toBe(
    "better-auth.session_token=synthetic.session",
  );
});

test("a cancelled prompt posts nothing; an unavailable provider fails without a request", async () => {
  const { client, sent } = scriptedClient(() => new Response("{}"));
  expect(
    await signInWithProvider(client, "apple", answering({ kind: "cancelled" })),
  ).toEqual({ kind: "cancelled" });
  const unavailable = await signInWithProvider(
    client,
    "google",
    answering({ kind: "unavailable" }),
  );
  expect(unavailable).toEqual({ kind: "failed", code: "unavailable" });
  expect(failureText("unavailable", "fallback")).toContain("not available");
  expect(sent).toEqual([]);
});

test("a refused token reports the API's code, and an unknown failure keeps its status", async () => {
  const answers = [
    Response.json({ code: "INVALID_TOKEN" }, { status: 401 }),
    Response.json({}, { status: 404 }),
    Response.json(
      { kind: "upgrade_required", minVersion: "2.0.0" },
      { status: 426 },
    ),
  ];
  const { client } = scriptedClient(() => answers.shift()!);
  const token = answering({
    kind: "token",
    token: "synthetic.token",
    nonce: NONCE,
  });
  expect(await signInWithProvider(client, "apple", token)).toEqual({
    kind: "failed",
    code: "INVALID_TOKEN",
  });
  expect(await signInWithProvider(client, "apple", token)).toEqual({
    kind: "failed",
    code: "status_404",
  });
  const old = await signInWithProvider(client, "apple", token);
  expect(old).toEqual({ kind: "failed", code: "upgrade_required" });
  expect(failureText("INVALID_TOKEN", "fallback")).toContain(
    "could not be verified",
  );
  expect(failureText("upgrade_required", "fallback")).toContain(
    "Update the app",
  );
  expect(failureText("something_new", "Could not sign in.")).toBe(
    "Could not sign in.",
  );
});

test("the name a provider hands over rides along for the first-run screen: Apple's parts joined, Google's display name", async () => {
  const apple = fakeApple(async () => ({
    identityToken: "synthetic.apple.token",
    fullName: { givenName: "Aisha", familyName: "Rahman" },
  }));
  expect(await nativeWith({ apple: apple.apple })("apple")).toEqual({
    kind: "token",
    token: "synthetic.apple.token",
    nonce: NONCE,
    name: "Aisha Rahman",
  });
  const google = fakeGoogle(async () => ({
    type: "success",
    data: { idToken: "synthetic.google.token", user: { name: "Aisha Rahman" } },
  }));
  expect(await nativeWith({ google: google.google })("google")).toMatchObject({
    kind: "token",
    name: "Aisha Rahman",
  });
});

test("no name comes with the token when the provider gives none: Apple after the first sign-in, a Google account without one", async () => {
  const later = fakeApple(async () => ({
    identityToken: "synthetic.apple.token",
    fullName: null,
  }));
  expect(await nativeWith({ apple: later.apple })("apple")).toEqual({
    kind: "token",
    token: "synthetic.apple.token",
    nonce: NONCE,
  });
  const blank = fakeApple(async () => ({
    identityToken: "synthetic.apple.token",
    fullName: { givenName: null, familyName: "  " },
  }));
  expect(await nativeWith({ apple: blank.apple })("apple")).not.toHaveProperty(
    "name",
  );
  const nameless = fakeGoogle(async () => ({
    type: "success",
    data: { idToken: "synthetic.google.token", user: { name: null } },
  }));
  expect(
    await nativeWith({ google: nameless.google })("google"),
  ).not.toHaveProperty("name");
});

test("a sign-in that went through carries the name; the request to the API never does", async () => {
  const { client, sent } = scriptedClient(
    () =>
      new Response(JSON.stringify({ redirect: false }), {
        status: 200,
        headers: { "set-cookie": SESSION },
      }),
  );
  const signIn = answering({
    kind: "token",
    token: "synthetic.apple.token",
    nonce: NONCE,
    name: "Aisha Rahman",
  });
  expect(await signInWithProvider(client, "apple", signIn)).toEqual({
    kind: "done",
    name: "Aisha Rahman",
  });
  const body: unknown = JSON.parse(sent[0]?.body ?? "null");
  expect(body).toEqual({
    provider: "apple",
    idToken: { token: "synthetic.apple.token", nonce: NONCE },
  });
  expect(SignInSocial(body)).not.toBeInstanceOf(ArkErrors);
});
