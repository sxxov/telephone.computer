import { expect, test } from "bun:test";
import { ArkErrors, type } from "arktype";
import { LocalOwnerContextResult } from "@common/contracts/context";
import {
  APP_VERSION_HEADER,
  UpgradeRequired,
} from "@common/contracts/http/app-version";
import { parseResponse } from "@common/contracts/parse-response";

const Response = type({ "+": "reject", kind: "'ready'", count: "number" }).or({
  "+": "reject",
  kind: "'pending'",
});
const chat = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "conversation-1",
} as const;
const source = { chat, messageId: "message-1", partId: "" };
const row = {
  status: "deleted",
  rowKind: "event",
  sequence: "1",
  source,
  observedAt: null,
} as const;
const contextResult: Extract<
  typeof LocalOwnerContextResult.infer,
  { kind: "local_neighbors"; status: "ok" }
> = {
  version: 1,
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  generation: "abcdef0123456789abcdef0123456789abcdef0123456789",
  accountId: chat.accountId,
  chat,
  requestedThroughSequence: null,
  kind: "local_neighbors",
  anchor: source,
  direction: "before",
  status: "ok",
  throughSequence: "1",
  coverage: "local_partial",
  rows: [row],
  nextCursorSequence: null,
};

test("response parsing accepts nested additions without changing the input", () => {
  const schema = type({
    "+": "reject",
    result: { "+": "reject", count: "number" },
  });
  const data = { result: { count: 2, added: true }, added: true };
  expect(parseResponse(schema, data)).toEqual(data);
  expect(data).toEqual({ result: { count: 2, added: true }, added: true });
  expect(schema.allows(data)).toBe(false);
});

test("response parsing accepts additions inside array rows", () => {
  const data = { ...contextResult, rows: [{ ...row, added: true }] };
  expect(parseResponse(LocalOwnerContextResult, data)).toEqual(data);
  expect(data.rows[0]?.added).toBe(true);
});

test("response parsing accepts additions inside nested union branches", () => {
  const schema = type({ "+": "reject", result: LocalOwnerContextResult });
  const data = {
    result: { ...contextResult, chat: { ...chat, added: true }, added: true },
  };
  expect(parseResponse(schema, data)).toEqual(data);
});

test("real context union accepts a valid local_neighbors response with nested additions", () => {
  const data = {
    ...contextResult,
    chat: { ...chat, added: true },
    rows: [{ ...row, source: { ...source, added: true }, added: true }],
  };
  expect(parseResponse(LocalOwnerContextResult, data)).toEqual(data);
  expect(LocalOwnerContextResult.allows(data)).toBe(false);
});

test("response parsing maps an unknown top-level kind to unsupported", () => {
  expect(parseResponse(Response, { kind: "future", added: true })).toEqual({
    kind: "unsupported",
  });
});

test("response parsing retains errors for an unknown nested kind", () => {
  const schema = type({ "+": "reject", result: Response });
  expect(parseResponse(schema, { result: { kind: "future" } })).toBeInstanceOf(
    ArkErrors,
  );
});

test("response parsing retains ordinary type mismatch errors", () => {
  expect(
    parseResponse(Response, { kind: "ready", count: "wrong" }),
  ).toBeInstanceOf(ArkErrors);
  expect(parseResponse(Response, { kind: 1 })).toBeInstanceOf(ArkErrors);
  expect(parseResponse(Response, {})).toBeInstanceOf(ArkErrors);
});

test("response parsing retains errors when union branches lack literal kinds", () => {
  const mixed = type({ "+": "reject", kind: "'ready'" }).or("string");
  const openKind = type({ "+": "reject", kind: "string", count: "number" }).or({
    "+": "reject",
    kind: "'pending'",
  });
  expect(parseResponse(mixed, { kind: "future" })).toBeInstanceOf(ArkErrors);
  expect(parseResponse(openKind, { kind: "future" })).toBeInstanceOf(ArkErrors);
});

test("app version contracts add a strict upgrade response without policy", () => {
  expect(APP_VERSION_HEADER).toBe("x-telephone-computer-app-version");
  expect(
    UpgradeRequired.allows({ kind: "upgrade_required", minVersion: "2" }),
  ).toBe(true);
  expect(
    UpgradeRequired.allows({
      kind: "upgrade_required",
      minVersion: "2",
      added: true,
    }),
  ).toBe(false);
});

test("a schema is derived once to ignore additions, however many responses it reads (deriving cost ~100 ms on a phone)", () => {
  const Reply = type({ "+": "reject", kind: "'ready'", count: "number" });
  let derived = 0;
  const original = Reply.onDeepUndeclaredKey.bind(Reply);
  Reply.onDeepUndeclaredKey = ((behavior: "ignore" | "delete" | "reject") => {
    derived += 1;
    return original(behavior);
  }) as typeof Reply.onDeepUndeclaredKey;
  for (let i = 0; i < 5; i += 1)
    expect(
      parseResponse(Reply, { kind: "ready", count: i, extra: 1 }),
    ).toMatchObject({ kind: "ready", count: i });
  expect(derived).toBe(1);
});
