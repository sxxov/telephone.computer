import { expect, test } from "bun:test";
import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { type } from "arktype";
import {
  ApiError,
  createApiClient,
  type ApiEvent,
  type ApiFetch,
  type ApiRoute,
} from "../../../packages/client/messenger/src/api/client";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import {
  createSessionCookies,
  type SecretStore,
} from "../../../packages/client/messenger/src/auth/session";

const ORIGIN = "https://api.example.test";
const SESSION =
  "better-auth.session_token=synthetic.token; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax";

type Sent = { url: string; init: Parameters<ApiFetch>[1] };

function memoryStore(): SecretStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItemAsync: async (key: string) => items.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      items.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      items.delete(key);
    },
  };
}

// A client over a scripted fetch: each call answers with the next response.
function harness(answers: readonly (() => Response)[]) {
  const store = memoryStore();
  const sent: Sent[] = [];
  const events: ApiEvent[] = [];
  let now = 1_000_000;
  const cookies = createSessionCookies(store, ORIGIN, () => now);
  const client = createApiClient({
    origin: ORIGIN,
    appVersion: "1.2.3",
    cookies,
    fetch: async (url, init) => {
      const answer = answers[sent.length];
      sent.push({ url, init: { ...init, headers: { ...init.headers } } });
      if (answer === undefined) throw new Error("No scripted response");
      return answer();
    },
    onEvent: (event: r<ApiEvent>) => events.push(event),
  });
  return {
    client,
    cookies,
    store,
    sent,
    events,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function json(status: number, body: unknown, setCookie?: string): Response {
  return Response.json(body, {
    status,
    headers: setCookie === undefined ? {} : { "set-cookie": setCookie },
  });
}

// A native sign-in's identity token and the nonce the app asked the provider to put in it (C126).
const social = {
  provider: "apple",
  idToken: {
    token: "synthetic.identity.token",
    nonce: "synthetic-nonce-of-43-characters-0123456789ab",
  },
} as const;

const me = {
  userId: "user-a",
  email: "person@example.test",
  emailVerified: true,
  name: null,
};

test("a call sends the stored session cookie and the app version, and keeps refreshed cookies", async () => {
  const api = harness([
    () => json(200, { token: "synthetic.token", user: {} }, SESSION),
    () => json(200, { ...me, future: "ignored" }),
  ]);
  const signIn = await api.client.call(routes.signInSocial, social);
  // Undeclared keys pass through untyped (target §8); callers copy fields.
  expect<unknown>(signIn).toEqual({
    kind: "response",
    status: 200,
    body: { token: "synthetic.token", user: {} },
  });
  const read = await api.client.call(routes.me, undefined);
  expect<unknown>(read).toEqual({
    kind: "response",
    status: 200,
    body: { ...me, future: "ignored" },
  });
  expect(api.sent.map((item: r<Sent>) => item.url)).toEqual([
    `${ORIGIN}/api/auth/sign-in/social`,
    `${ORIGIN}/v2/me`,
  ]);
  expect(api.sent[0]?.init.headers.Cookie).toBeUndefined();
  expect(api.sent[1]?.init.headers).toEqual({
    [APP_VERSION_HEADER]: "1.2.3",
    "expo-origin": "telephone-computer://",
    Cookie: "better-auth.session_token=synthetic.token",
  });
  expect(
    api.sent.every((item: r<Sent>) => item.init.credentials === "omit"),
  ).toBe(true);
  api.advance(604_800_001);
  expect(await api.cookies.header()).toBe("");
});

test("401 unauthenticated ends a session that was sent, once, and maps to sign-in", async () => {
  const api = harness([
    () => json(200, {}, SESSION),
    () => json(401, { kind: "unauthenticated" }),
    () => json(401, { kind: "unauthenticated" }),
  ]);
  await api.client.call(routes.signInSocial, social);
  expect(await api.client.call(routes.me, undefined)).toEqual({
    kind: "unauthenticated",
  });
  expect(api.events).toEqual([{ kind: "session_ended" }]);
  expect(api.store.items.size).toBe(0);
  // Signed out already: the next 401 is the expected answer, not a new event.
  expect(await api.client.call(routes.me, undefined)).toEqual({
    kind: "unauthenticated",
  });
  expect(api.sent[2]?.init.headers.Cookie).toBeUndefined();
  expect(api.events).toHaveLength(1);
});

test("a library 401 (a refused identity token) reaches the route instead of ending the session", async () => {
  const api = harness([
    () => json(401, { code: "INVALID_TOKEN", message: "Invalid token" }),
  ]);
  expect<unknown>(await api.client.call(routes.signInSocial, social)).toEqual({
    kind: "response",
    status: 401,
    body: { code: "INVALID_TOKEN", message: "Invalid token" },
  });
  expect(api.events).toEqual([]);
});

test("426 upgrade_required maps to the update screen with the minimum version", async () => {
  const api = harness([
    () => json(426, { kind: "upgrade_required", minVersion: "2.0.0" }),
  ]);
  expect(await api.client.call(routes.me, undefined)).toEqual({
    kind: "upgrade_required",
    minVersion: "2.0.0",
  });
  expect(api.events).toEqual([
    { kind: "upgrade_required", minVersion: "2.0.0" },
  ]);
});

test("an unknown response kind is unsupported, not an error", async () => {
  const Result = type({ kind: "'created'", id: "string" }).or({
    kind: "'conflict'",
  });
  const create: ApiRoute<{ name: string }, typeof Result> = {
    method: "POST",
    path: "/v2/things",
    request: type({ "+": "reject", name: "string" }),
    response: Result,
  };
  const api = harness([
    () => json(202, { kind: "queued_later", extra: true }),
    () => json(409, { kind: "conflict", detail: "ignored" }),
  ]);
  expect(await api.client.call(create, { name: "a" })).toEqual({
    kind: "unsupported",
    status: 202,
  });
  expect<unknown>(await api.client.call(create, { name: "a" })).toEqual({
    kind: "response",
    status: 409,
    body: { kind: "conflict", detail: "ignored" },
  });
  expect(api.sent[0]?.init.body).toBe('{"name":"a"}');
});

test("a 5xx carrying one of the route's kinds is that outcome; any other 5xx body throws", async () => {
  const Result = type({ kind: "'found'", id: "string" }).or({
    "+": "reject",
    kind: "'tenant_unavailable'",
  });
  const read: ApiRoute<unknown, typeof Result> = {
    method: "GET",
    path: "/v2/things/a",
    request: null,
    response: Result,
  };
  const api = harness([
    () => json(503, { kind: "tenant_unavailable" }),
    () => json(503, { kind: "llm_budget_reached", resetsAt: "2026-11-01" }),
    () => json(503, { kind: "internal_error", requestId: "request-b" }),
    () => json(500, { error: "boom" }),
  ]);
  expect<unknown>(await api.client.call(read, undefined)).toEqual({
    kind: "response",
    status: 503,
    body: { kind: "tenant_unavailable" },
  });
  await expect(api.client.call(read, undefined)).rejects.toMatchObject({
    code: "internal_error",
    status: 503,
  });
  await expect(api.client.call(read, undefined)).rejects.toMatchObject({
    code: "internal_error",
    status: 503,
    requestId: "request-b",
  });
  await expect(api.client.call(read, undefined)).rejects.toMatchObject({
    code: "internal_error",
    status: 500,
  });
});

test("requests are strict and unusable answers throw", async () => {
  const api = harness([
    () => json(500, { kind: "internal_error", requestId: "request-a" }),
    () => json(200, { userId: 1 }),
    () => new Response("not json", { status: 200 }),
  ]);
  await expect(
    api.client.call(routes.signInSocial, { ...social, extra: 1 }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  expect(api.sent).toHaveLength(0);
  const failure = api.client.call(routes.me, undefined);
  await expect(failure).rejects.toBeInstanceOf(ApiError);
  await expect(failure).rejects.toMatchObject({
    code: "internal_error",
    status: 500,
    requestId: "request-a",
  });
  await expect(api.client.call(routes.me, undefined)).rejects.toMatchObject({
    code: "invalid_response",
  });
  await expect(api.client.call(routes.me, undefined)).rejects.toMatchObject({
    code: "invalid_response",
  });
});

test("sign-out's expired cookie removes the stored session", async () => {
  const api = harness([
    () => json(200, {}, SESSION),
    () =>
      json(
        200,
        { success: true },
        "better-auth.session_token=; Max-Age=0; Path=/",
      ),
  ]);
  await api.client.call(routes.signInSocial, social);
  expect(api.store.items.size).toBe(1);
  await api.client.call(routes.signOut, {});
  expect(api.store.items.size).toBe(0);
  expect(api.sent[1]?.init.headers.Cookie).toBe(
    "better-auth.session_token=synthetic.token",
  );
});
