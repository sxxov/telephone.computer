import { expect, test } from "bun:test";

import {
  LocalContextFound,
  LocalContextSequence,
  LocalContextSource,
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  MAX_LOCAL_CONTEXT_ITEMS,
  MAX_LOCAL_CONTEXT_REQUEST_BYTES,
  MAX_LOCAL_CONTEXT_RESULT_BYTES,
  type LocalContextFound as LocalContextFoundValue,
  type LocalContextSource as LocalContextSourceValue,
  type LocalOwnerContextQuery as LocalOwnerContextQueryValue,
  type LocalOwnerContextResult as LocalOwnerContextResultValue,
} from "../../packages/contracts/src/context.js";

const chat = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "conversation-1",
} as const;
const source: LocalContextSourceValue = {
  chat,
  messageId: "message-1",
};
const scope = {
  version: 1,
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  generation: "abcdef0123456789abcdef0123456789abcdef0123456789",
  accountId: chat.accountId,
  chat,
} as const;
const found: LocalContextFoundValue = {
  status: "found",
  rowKind: "event",
  sequence: "1",
  source: { ...source, partId: "" },
  eventSourceTime: "2026-10-02T05:00:00.123456789Z",
  observedAt: null,
  originalMessageAt: null,
  text: "local event text",
  mediaPresent: true,
  replyTo: null,
};

function idsQuery(
  sources: r<Extract<LocalOwnerContextQueryValue, { kind: "ids" }>["sources"]>,
  throughSequence: string | null = null,
): LocalOwnerContextQueryValue {
  return {
    ...scope,
    throughSequence,
    kind: "ids",
    sources: [...sources],
  };
}

function foundResult(
  items: r<
    Extract<
      LocalOwnerContextResultValue,
      { kind: "ids"; status: "ok" }
    >["items"]
  >,
): LocalOwnerContextResultValue {
  return {
    ...scope,
    requestedThroughSequence: null,
    kind: "ids",
    status: "ok",
    throughSequence: "1",
    coverage: "local_partial",
    items: [...items],
  };
}

test("context query variants are concrete, reject excess fields, and require realm-free chat", () => {
  const ids: LocalOwnerContextQueryValue = {
    ...scope,
    kind: "ids",
    sources: [source],
    throughSequence: null,
  };
  const neighbors: LocalOwnerContextQueryValue = {
    ...scope,
    kind: "local_neighbors",
    anchor: source,
    direction: "before",
    limit: 16,
    throughSequence: null,
    cursorSequence: null,
  };
  expect(LocalOwnerContextQuery.allows(ids)).toBe(true);
  expect(LocalOwnerContextQuery.allows(neighbors)).toBe(true);
  expect(LocalOwnerContextQuery.allows({ ...ids, anchor: source })).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({ ...neighbors, sources: [source] }),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({
      ...ids,
      chat: { ...chat, realmId: "unsupported-realm" },
    }),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({
      ...neighbors,
      throughSequence: "1",
      cursorSequence: null,
    }),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({
      ...neighbors,
      throughSequence: null,
      cursorSequence: "1",
    }),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({
      ...ids,
      sources: [{ ...source, partId: null }],
    }),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({
      ...ids,
      sources: [{ ...source, revisionId: null }],
    }),
  ).toBe(false);
});

test("neighbor limits are strict integers from one through sixteen", () => {
  const query = {
    ...scope,
    kind: "local_neighbors",
    anchor: source,
    direction: "after",
    limit: 1,
    throughSequence: null,
    cursorSequence: null,
  };
  expect(LocalOwnerContextQuery.allows(query)).toBe(true);
  expect(
    LocalOwnerContextQuery.allows({ ...query, limit: MAX_LOCAL_CONTEXT_ITEMS }),
  ).toBe(true);
  for (const limit of [0, -1, 1.5, 17, Number.MAX_SAFE_INTEGER, "1"]) {
    expect(LocalOwnerContextQuery.allows({ ...query, limit })).toBe(false);
  }
});

test("sequence strings are canonical positive signed int64 decimals", () => {
  for (const value of ["1", "9", "10", "9223372036854775807"]) {
    expect(LocalContextSequence.allows(value)).toBe(true);
  }
  for (const value of [
    "0",
    "00",
    "01",
    "+1",
    "-1",
    "1.0",
    " 1",
    "9223372036854775808",
    "99999999999999999999",
  ]) {
    expect(LocalContextSequence.allows(value)).toBe(false);
  }
  expect(LocalOwnerContextQuery.allows(idsQuery([source], "0"))).toBe(true);
  expect(LocalContextFound.allows({ ...found, sequence: "0" })).toBe(false);
});

test("source IDs preserve absent and empty parts while only query IDs may name revision zero", () => {
  const withoutPart: LocalContextSourceValue = { chat, messageId: "message-1" };
  const emptyPart: LocalContextSourceValue = {
    chat,
    messageId: "message-1",
    partId: "",
  };
  const revisionZero: LocalContextSourceValue = {
    chat,
    messageId: "message-1",
    revisionId: "0",
  };
  expect(LocalContextSource.allows(withoutPart)).toBe(true);
  expect(LocalContextSource.allows(emptyPart)).toBe(true);
  expect(LocalContextSource.allows(revisionZero)).toBe(true);
  expect(LocalOwnerContextQuery.allows(idsQuery([withoutPart]))).toBe(true);
  expect(LocalOwnerContextQuery.allows(idsQuery([emptyPart]))).toBe(true);
  expect(LocalOwnerContextQuery.allows(idsQuery([revisionZero]))).toBe(true);
  expect(
    LocalContextFound.allows({
      ...found,
      source: { ...source, partId: "", revisionId: "0" },
    }),
  ).toBe(false);
  expect(
    LocalContextFound.allows({
      ...found,
      source: { ...source, partId: "", revisionId: "" },
    }),
  ).toBe(false);
});

test("ID queries contain one through sixteen source references", () => {
  const sources = Array.from(
    { length: MAX_LOCAL_CONTEXT_ITEMS },
    (_, index) => ({
      chat,
      messageId: `message-${index + 1}`,
    }),
  );
  expect(LocalOwnerContextQuery.allows(idsQuery([source]))).toBe(true);
  expect(LocalOwnerContextQuery.allows(idsQuery([]))).toBe(false);
  expect(LocalOwnerContextQuery.allows(idsQuery(sources))).toBe(true);
  expect(LocalOwnerContextQuery.allows(idsQuery([...sources, source]))).toBe(
    false,
  );
});

test("ID results accept repeated IDs in supplied order and require the per-ID status shape", () => {
  const repeated = { chat, messageId: "message-repeat" };
  const requested = [repeated, source, repeated];
  const result = foundResult([
    { requested: repeated, status: "missing" },
    { requested: source, status: "found", row: found },
    { requested: repeated, status: "unavailable" },
  ]);
  const parsed = LocalOwnerContextResult.assert(result);
  if (parsed.kind !== "ids" || parsed.status !== "ok")
    throw new Error("Expected an OK IDs result");
  expect(
    parsed.items.map(
      (item: r<(typeof parsed.items)[number]>) => item.requested.messageId,
    ),
  ).toEqual(["message-repeat", "message-1", "message-repeat"]);
  expect(
    parsed.items.map((item: r<(typeof parsed.items)[number]>) => item.status),
  ).toEqual(["missing", "found", "unavailable"]);
  expect(
    LocalOwnerContextResult.allows({
      ...result,
      items: [{ requested: source, status: "ok" }],
    }),
  ).toBe(false);
});

test("found rows keep separate instants, expose only media presence, and reject bad text", () => {
  expect(LocalContextFound.allows(found)).toBe(true);
  expect(
    LocalContextFound.allows({ ...found, mediaHandle: "opaque-local-media" }),
  ).toBe(false);
  expect(LocalContextFound.allows({ ...found, text: "bad\0text" })).toBe(false);
  expect(
    LocalContextFound.allows({
      ...found,
      eventSourceTime: "2026-10-02T05:00:00+00:00",
    }),
  ).toBe(false);
  expect(
    LocalContextFound.allows({
      ...found,
      originalMessageAt: "2026-10-02T05:00:00Z",
      observedAt: "2026-10-02T05:01:00Z",
    }),
  ).toBe(true);
  expect(
    LocalContextFound.allows({
      ...found,
      text: "😀".repeat(8000),
    }),
  ).toBe(true);
  expect(
    LocalContextFound.allows({
      ...found,
      text: "😀".repeat(8001),
    }),
  ).toBe(false);
});

test("deleted event and removal rows are strict tombstones without content or media", () => {
  const eventTombstone = {
    status: "deleted",
    rowKind: "event",
    sequence: "2",
    source: { ...source, partId: "part-1" },
    observedAt: null,
  };
  const removalTombstone = {
    status: "deleted",
    rowKind: "removal",
    sequence: "3",
    source,
    observedAt: "2026-10-02T05:02:00Z",
  };
  const base = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_neighbors",
    status: "ok",
    throughSequence: "3",
    coverage: "local_partial",
    anchor: source,
    direction: "before",
    nextCursorSequence: null,
  };
  expect(
    LocalOwnerContextResult.allows({ ...base, rows: [eventTombstone] }),
  ).toBe(true);
  expect(
    LocalOwnerContextResult.allows({ ...base, rows: [removalTombstone] }),
  ).toBe(true);
  expect(
    LocalOwnerContextResult.allows({
      ...base,
      rows: [{ ...eventTombstone, text: "scrubbed text" }],
    }),
  ).toBe(false);
  expect(
    LocalOwnerContextResult.allows({
      ...base,
      rows: [{ ...removalTombstone, mediaHandle: "old-handle" }],
    }),
  ).toBe(false);
});

test("UTF-8 byte bounds apply to identity fields separately from character count", () => {
  const fourByteId = "💡".repeat(64);
  expect(LocalContextSource.allows({ ...source, messageId: fourByteId })).toBe(
    true,
  );
  expect(
    LocalContextSource.allows({ ...source, messageId: `${fourByteId}💡` }),
  ).toBe(false);
  expect(
    LocalContextSource.allows({ ...source, messageId: "a".repeat(256) }),
  ).toBe(true);
  expect(
    LocalContextSource.allows({ ...source, messageId: "a".repeat(257) }),
  ).toBe(false);
});

test("schemas bound fields and counts while complete serialized byte caps remain consumer checks", () => {
  expect(MAX_LOCAL_CONTEXT_REQUEST_BYTES).toBe(8192);
  expect(MAX_LOCAL_CONTEXT_RESULT_BYTES).toBe(65536);

  const longIdentitySources = Array.from(
    { length: MAX_LOCAL_CONTEXT_ITEMS },
    (_, index) => ({
      chat: {
        network: "whatsapp" as const,
        accountId: "a".repeat(256),
        conversationId: `c${index}`.padEnd(256, "c"),
      },
      messageId: "m".repeat(256),
      partId: "p".repeat(256),
      revisionId: "r".repeat(256),
    }),
  );
  const largeQuery = idsQuery(longIdentitySources);
  expect(LocalOwnerContextQuery.allows(largeQuery)).toBe(true);
  expect(
    new TextEncoder().encode(JSON.stringify(largeQuery)).byteLength,
  ).toBeGreaterThan(MAX_LOCAL_CONTEXT_REQUEST_BYTES);

  const oversizedResults = foundResult(
    Array.from({ length: 3 }, (_, index) => ({
      requested: { chat, messageId: `long-${index}` },
      status: "found" as const,
      row: { ...found, sequence: `${index + 1}`, text: "x".repeat(32000) },
    })),
  );
  expect(LocalOwnerContextResult.allows(oversizedResults)).toBe(true);
  expect(
    new TextEncoder().encode(JSON.stringify(oversizedResults)).byteLength,
  ).toBeGreaterThan(MAX_LOCAL_CONTEXT_RESULT_BYTES);
  expect(LocalContextFound.allows({ ...found, text: "x".repeat(32001) })).toBe(
    false,
  );
});
