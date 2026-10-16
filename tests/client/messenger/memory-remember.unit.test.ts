import { afterEach, expect, test } from "bun:test";
import {
  invalidateRememberRequests,
  readRememberRequest,
  rememberRequestQuery,
  requestRemember,
} from "../../../packages/client/messenger/src/features/memories/remember";
import { memoryKeys } from "../../../packages/client/messenger/src/features/memories/queries";
import { scriptedClient } from "./api.support";
import { queryHarness } from "./query.support";

// Remember this (P3-18): the request, how it is read, and what a sync status hint reads again.

const CHAT_KEY = "c".repeat(64);
const harness = queryHarness();
afterEach(() => harness.reset());

const json = (body: unknown, status = 200) => Response.json(body, { status });

test("a request carries ids only, as one strict request, and each answer maps to what the app shows", async () => {
  const answers = [
    () =>
      json(
        { kind: "requested", requestId: "request-1", status: "pending" },
        201,
      ),
    () =>
      json({ kind: "existing", requestId: "request-1", status: "processing" }),
    () => json({ kind: "not_found" }, 404),
    () => json({ kind: "too_many_open" }, 429),
    () => json({ kind: "something_newer" }),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  const ask = () => requestRemember(client, CHAT_KEY, "message-9");
  expect(await ask()).toEqual({ kind: "requested", requestId: "request-1" });
  expect(await ask()).toEqual({ kind: "existing", requestId: "request-1" });
  expect(await ask()).toEqual({ kind: "not_found" });
  expect(await ask()).toEqual({ kind: "too_many_open" });
  expect(await ask()).toEqual({ kind: "unsupported" });
  expect(sent[0]).toMatchObject({ method: "POST" });
  expect(new URL(sent[0]!.url).pathname).toBe("/v2/memories/remember");
  expect(JSON.parse(sent[0]!.body!)).toEqual({
    chatKey: CHAT_KEY,
    sourceMessageId: "message-9",
  });
  // A chat key the API would refuse never leaves the app.
  await expect(requestRemember(client, "short", "message-9")).rejects.toThrow();
  expect(sent).toHaveLength(5);
});

test("a request reads as pending until it ends, then done with its memory, nothing to remember, or failed", async () => {
  const request = (fields: object) =>
    json({
      kind: "request",
      requestId: "request-1",
      chatKey: CHAT_KEY,
      sourceMessageId: "message-9",
      ...fields,
    });
  const answers = [
    () => request({ status: "pending" }),
    () => request({ status: "processing" }),
    () => request({ status: "done", memoryId: "memory-1" }),
    () => request({ status: "nothing_to_remember" }),
    () => request({ status: "failed" }),
    () => json({ kind: "not_found" }, 404),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  const read = () => readRememberRequest(client, "request-1");
  const pending = { kind: "status", state: "pending" } as const;
  expect(await read()).toEqual(pending);
  expect(await read()).toEqual(pending);
  expect(await read()).toEqual({
    kind: "status",
    state: "done",
    memoryId: "memory-1",
  });
  expect(await read()).toEqual({
    kind: "status",
    state: "nothing_to_remember",
  });
  expect(await read()).toEqual({ kind: "status", state: "failed" });
  expect(await read()).toEqual({ kind: "not_found" });
  expect(sent.map((item) => new URL(item.url).pathname)).toEqual(
    Array(6).fill("/v2/memories/remember/request-1"),
  );
  expect(sent.every((item) => item.method === "GET")).toBe(true);
});

test("the read is keyed under the user's memory keys and never polls: a sync status hint reads the pending ones again", async () => {
  const { client } = scriptedClient(() =>
    json({
      kind: "request",
      requestId: "request-1",
      chatKey: CHAT_KEY,
      sourceMessageId: "message-9",
      status: "pending",
    }),
  );
  const options = rememberRequestQuery(client, "user-a", "request-1");
  expect([...options.queryKey]).toEqual([
    "memories",
    "user-a",
    "remember",
    "request-1",
  ]);
  expect(options.queryKey.slice(0, 2)).toEqual([...memoryKeys.all("user-a")]);
  expect(options.staleTime).toBe(Infinity);
  expect(options).not.toHaveProperty("refetchInterval");

  const cache = harness.client() as unknown as {
    fetchQuery(options: unknown): Promise<unknown>;
    setQueryData(key: readonly unknown[], data: unknown): void;
    getQueryState(
      key: readonly unknown[],
    ): { isInvalidated: boolean } | undefined;
    invalidateQueries(filters: unknown): Promise<void>;
  };
  const pending = ["memories", "user-a", "remember", "request-1"] as const;
  const done = ["memories", "user-a", "remember", "request-2"] as const;
  const other = [
    "memories",
    "user-a",
    "sources",
    CHAT_KEY,
    "message-9",
  ] as const;
  cache.setQueryData(pending, { kind: "status", state: "pending" });
  cache.setQueryData(done, { kind: "status", state: "done", memoryId: "m" });
  cache.setQueryData(other, "cached");
  await invalidateRememberRequests(cache as never);
  expect(
    [pending, done, other].map(
      (key) => cache.getQueryState(key)?.isInvalidated,
    ),
  ).toEqual([true, false, false]);
});
