import { expect, test } from "bun:test";
import { type } from "arktype";
import {
  ApiError,
  type ApiRoute,
} from "../../../packages/client/messenger/src/api/client";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import { errorText } from "../../../packages/client/messenger/src/features/account/messages";
import { signInWithProvider } from "../../../packages/client/messenger/src/features/account/sign-in";
import { API_REQUEST_TIMEOUT_MS } from "../../../packages/client/messenger/src/limits";
import { scriptedClient } from "./api.support";
import { fakeTimers } from "./timers.support";

// Every API request has a deadline (C131): a stalled connection ends in a
// reason, not a hang, on a clock the test moves by hand.

const Pong = type({ ok: "boolean" });
const ping: ApiRoute<undefined, typeof Pong> = {
  method: "GET",
  path: "/v2/ping",
  request: null,
  response: Pong,
};

/** A fetch that answers when the test says so, and fails as a real one does when its signal aborts. */
function stalledServer() {
  const signals: AbortSignal[] = [];
  const answer = (
    _url: URL,
    _sent: unknown,
    signal: AbortSignal | undefined,
  ): Promise<Response> =>
    new Promise<Response>((_resolve, reject) => {
      if (signal === undefined) return;
      signals.push(signal);
      const aborted = () =>
        reject(new DOMException("The operation was aborted", "AbortError"));
      if (signal.aborted) aborted();
      else signal.addEventListener("abort", aborted);
    });
  return { answer, signals };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("The request did not fail");
}

test("a request that gets no answer ends at the default budget as a timeout, with how long it waited", async () => {
  const timers = fakeTimers();
  const server = stalledServer();
  const { client } = scriptedClient(server.answer, {
    timers,
    timeoutMs: API_REQUEST_TIMEOUT_MS,
  });
  const result = failure(client.call(ping, undefined));
  await Bun.sleep(0);
  timers.advance(API_REQUEST_TIMEOUT_MS - 1);
  expect(server.signals[0]?.aborted).toBe(false);
  timers.advance(1);
  const error = await result;
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({
    code: "timeout",
    status: null,
    waitedMs: API_REQUEST_TIMEOUT_MS,
  });
  expect(server.signals[0]?.aborted).toBe(true);
  expect(timers.pending()).toBe(0);
});

test("the budget is 30 seconds unless a client is given another", () => {
  expect(API_REQUEST_TIMEOUT_MS).toBe(30_000);
});

test("an answer in time leaves no timer behind and no timeout", async () => {
  const timers = fakeTimers();
  const { client } = scriptedClient(() => Response.json({ ok: true }), {
    timers,
    timeoutMs: 5_000,
  });
  const result = await client.call(ping, undefined);
  expect(result).toEqual({ kind: "response", status: 200, body: { ok: true } });
  expect(timers.pending()).toBe(0);
});

test("a caller that aborts is not a timeout: its abort is rethrown and the timer is cleared", async () => {
  const timers = fakeTimers();
  const server = stalledServer();
  const { client } = scriptedClient(server.answer, {
    timers,
    timeoutMs: 5_000,
  });
  const caller = new AbortController();
  const result = failure(client.call(ping, undefined, caller.signal));
  await Bun.sleep(0);
  caller.abort();
  const error = await result;
  expect(error).not.toBeInstanceOf(ApiError);
  expect((error as Error).name).toBe("AbortError");
  expect(timers.pending()).toBe(0);
  // A signal that was already aborted never reaches the network.
  const early = new AbortController();
  early.abort();
  const second = failure(client.call(ping, undefined, early.signal));
  await Bun.sleep(0);
  expect(server.signals.at(-1)?.aborted).toBe(true);
  expect(((await second) as Error).name).toBe("AbortError");
});

test("a request the app cannot build fails at once, without a deadline running", async () => {
  const timers = fakeTimers();
  const { client, sent } = scriptedClient(() => Response.json({}), {
    timers,
    timeoutMs: 5_000,
  });
  const error = await failure(
    client.call(routes.signInSocial, { provider: "apple" }),
  );
  expect(error).toMatchObject({ code: "invalid_request" });
  expect(sent).toEqual([]);
  expect(timers.pending()).toBe(0);
});

test("a sign-in that gets no answer ends in the timeout, and the screen says the service did not answer", async () => {
  const timers = fakeTimers();
  const server = stalledServer();
  const { client } = scriptedClient(server.answer, {
    timers,
    timeoutMs: 8_000,
  });
  const outcome = failure(
    signInWithProvider(client, "google", async () => ({
      kind: "token",
      token: "synthetic.identity.token",
      nonce: "synthetic-nonce-of-43-characters-0123456789ab",
    })),
  );
  await Bun.sleep(0);
  timers.advance(8_000);
  const error = await outcome;
  expect(error).toMatchObject({ code: "timeout", waitedMs: 8_000 });
  expect(errorText(error)).toBe(
    "The account service did not answer. Check your connection and try again.",
  );
  // Any other API failure keeps its own text.
  expect(errorText(new ApiError("internal_error", 500))).toBe(
    "The account service is unavailable. Try again.",
  );
});
