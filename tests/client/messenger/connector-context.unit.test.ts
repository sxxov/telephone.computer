import { beforeEach, expect, mock, test } from "bun:test";

import type { LocalConnection } from "@common/contracts/connector";
import {
  MAX_LOCAL_CONTEXT_ITEMS,
  MAX_LOCAL_CONTEXT_REQUEST_BYTES,
  MAX_LOCAL_CONTEXT_RESULT_BYTES,
  type LocalContextDeleted,
  type LocalContextFound,
  type LocalContextSource,
  type LocalOwnerContextQuery,
  type LocalOwnerContextResult,
} from "@common/contracts/context";

interface NativeCall {
  network: string;
  connectionId: string;
  generation: string;
  accountId: string;
  query: string;
}

const nativeState: {
  calls: NativeCall[];
  response: string;
  wait: Promise<void> | null;
  started: (() => void) | null;
} = {
  calls: [],
  response: "",
  wait: null,
  started: null,
};

await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
    ConnectorRuntime: {
      async readLocalContext(
        network: r<string>,
        connectionId: r<string>,
        generation: r<string>,
        accountId: r<string>,
        query: r<string>,
      ): Promise<string> {
        nativeState.calls.push({
          network,
          connectionId,
          generation,
          accountId,
          query,
        });
        nativeState.started?.();
        if (nativeState.wait !== null) await nativeState.wait;
        return nativeState.response;
      },
    },
  }),
);

const { readLocalConnectorContext } =
  await import("../../../packages/client/messenger/src/connectors/runtime.js");

const connection: LocalConnection = {
  version: 1,
  network: "whatsapp",
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  generation: "abcdef0123456789abcdef0123456789abcdef0123456789",
};
const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const otherChat = { ...chat, conversationId: "chat-b" };
const source = {
  chat,
  messageId: "message-a",
  partId: "part-a",
} as const satisfies LocalContextSource;
const scope = {
  version: 1,
  connectionId: connection.connectionId,
  generation: connection.generation,
  accountId: "account-a",
  chat,
} as const;
const row: LocalContextFound = {
  status: "found",
  rowKind: "event",
  sequence: "8",
  source,
  eventSourceTime: "2026-10-02T05:00:00.123456789Z",
  observedAt: "2026-10-02T05:01:00Z",
  originalMessageAt: "2026-10-02T05:00:00Z",
  text: "local context text",
  mediaPresent: true,
  replyTo: null,
};

function neighboringRow(sequence: r<string>): LocalContextFound {
  return {
    ...row,
    sequence,
    source: { ...source, messageId: `neighbor-${sequence}` },
  };
}

beforeEach(() => {
  nativeState.calls = [];
  nativeState.response = "";
  nativeState.wait = null;
  nativeState.started = null;
});

function idsQuery(
  sources: r<Extract<LocalOwnerContextQuery, { kind: "ids" }>["sources"]>,
  throughSequence: string | null = null,
): Extract<LocalOwnerContextQuery, { kind: "ids" }> {
  return {
    ...scope,
    throughSequence,
    kind: "ids",
    sources: [...sources],
  };
}

function neighborQuery(
  direction: "before" | "after",
  cursorSequence: string | null,
  throughSequence: string | null,
  limit = 4,
): Extract<LocalOwnerContextQuery, { kind: "local_neighbors" }> {
  return {
    ...scope,
    kind: "local_neighbors",
    anchor: source,
    direction,
    limit,
    throughSequence,
    cursorSequence,
  };
}

function idsResult(
  items: r<
    Extract<LocalOwnerContextResult, { kind: "ids"; status: "ok" }>["items"]
  >,
  requestedThroughSequence: string | null = null,
  throughSequence = "10",
): Extract<LocalOwnerContextResult, { kind: "ids"; status: "ok" }> {
  return {
    ...scope,
    requestedThroughSequence,
    kind: "ids",
    status: "ok",
    throughSequence,
    coverage: "local_partial",
    items: [...items],
  };
}

function neighborResult(
  rows: r<readonly (LocalContextFound | LocalContextDeleted)[]>,
  direction: "before" | "after",
  cursorSequence: string | null,
  throughSequence: string,
  nextCursorSequence: string | null,
): Extract<LocalOwnerContextResult, { kind: "local_neighbors"; status: "ok" }> {
  return {
    ...scope,
    requestedThroughSequence: cursorSequence === null ? null : throughSequence,
    kind: "local_neighbors",
    status: "ok",
    throughSequence,
    coverage: "local_partial",
    anchor: source,
    direction,
    rows: [...rows],
    nextCursorSequence,
  };
}

function setNativeResponse(response: r<LocalOwnerContextResult>): void {
  nativeState.response = JSON.stringify(response);
}

test("connector context sends the exact scoped five-argument native request", async () => {
  const query = idsQuery([source, { ...source, messageId: "message-b" }], "10");
  setNativeResponse(
    idsResult(
      [
        { requested: source, status: "found", row },
        { requested: { ...source, messageId: "message-b" }, status: "missing" },
      ],
      "10",
      "10",
    ),
  );

  const result = await readLocalConnectorContext(
    connection,
    "account-a",
    query,
  );

  expect(nativeState.calls).toEqual([
    {
      network: "whatsapp",
      connectionId: connection.connectionId,
      generation: connection.generation,
      accountId: "account-a",
      query: JSON.stringify(query),
    },
  ]);
  expect(result).toEqual(JSON.parse(nativeState.response));
});

test("captured connection, query, source list, and native arguments survive caller mutation during await", async () => {
  const mutableConnection: LocalConnection = { ...connection };
  const mutableSources: LocalContextSource[] = [source];
  const proposed: Extract<LocalOwnerContextQuery, { kind: "ids" }> = {
    ...scope,
    kind: "ids",
    sources: mutableSources,
    throughSequence: null,
  };
  const expectedQuery = JSON.stringify(proposed);
  setNativeResponse(
    idsResult([{ requested: source, status: "found", row }], null, "10"),
  );

  let releaseNative: () => void = () => {};
  let signalStarted: () => void = () => {};
  const started = new Promise<void>(
    (resolve: r<(value?: void | r<PromiseLike<void>>) => void>) => {
      signalStarted = () => resolve();
    },
  );
  nativeState.wait = new Promise<void>(
    (resolve: r<(value?: void | r<PromiseLike<void>>) => void>) => {
      releaseNative = () => resolve();
    },
  );
  nativeState.started = () => signalStarted?.();
  const pending = readLocalConnectorContext(
    mutableConnection,
    "account-a",
    proposed,
  );
  await started;

  mutableConnection.connectionId =
    "fedcba9876543210fedcba9876543210fedcba9876543210";
  mutableConnection.generation =
    "0123456789abcdef0123456789abcdef0123456789abcdef";
  proposed.connectionId = mutableConnection.connectionId;
  mutableSources.push({ ...source, messageId: "late-mutation" });
  releaseNative?.();

  expect(await pending).toEqual(JSON.parse(nativeState.response));
  expect(nativeState.calls[0]?.query).toBe(expectedQuery);
  expect(nativeState.calls[0]?.connectionId).toBe(connection.connectionId);
  expect(nativeState.calls[0]?.generation).toBe(connection.generation);
});

test("request validation rejects foreign scopes and oversized serialized input before native call", async () => {
  const valid = idsQuery([source]);
  await expect(
    readLocalConnectorContext(connection, "account-a", {
      ...valid,
      generation: "000000000000000000000000000000000000000000000000",
    }),
  ).rejects.toThrow("Foreign local context request");
  await expect(
    readLocalConnectorContext(connection, "account-b", valid),
  ).rejects.toThrow("Foreign local context request");
  await expect(
    readLocalConnectorContext(connection, "account-a", {
      ...valid,
      sources: [{ ...source, chat: otherChat }],
    }),
  ).rejects.toThrow("Foreign local context request");

  const sources = Array.from(
    { length: MAX_LOCAL_CONTEXT_ITEMS },
    (_, index) => ({
      chat,
      messageId: `message-${index}`.padEnd(256, "m"),
      partId: "p".repeat(256),
      revisionId: "r".repeat(256),
    }),
  );
  const oversized = idsQuery(sources);
  expect(
    new TextEncoder().encode(JSON.stringify(oversized)).byteLength,
  ).toBeGreaterThan(MAX_LOCAL_CONTEXT_REQUEST_BYTES);
  await expect(
    readLocalConnectorContext(connection, "account-a", oversized),
  ).rejects.toThrow("Local context request exceeds bound");
  expect(nativeState.calls).toEqual([]);
});

test("scope mismatch errors return exact echoes without rows", async () => {
  const foreignChat = { ...chat, accountId: "another-account" };
  const foreignSource = { ...source, chat: foreignChat };
  const query = {
    ...idsQuery([foreignSource], "10"),
    chat: foreignChat,
  };
  const scopeMismatch: LocalOwnerContextResult = {
    ...scope,
    chat: foreignChat,
    requestedThroughSequence: "10",
    kind: "ids",
    status: "scope_mismatch",
    throughSequence: null,
  };
  nativeState.response = JSON.stringify(scopeMismatch);

  await expect(
    readLocalConnectorContext(connection, "account-a", query),
  ).resolves.toEqual(scopeMismatch);
  expect(nativeState.calls).toHaveLength(1);
  expect(JSON.parse(nativeState.calls[0]?.query ?? "{}")).toEqual(query);
  expect("items" in scopeMismatch).toBe(false);

  const neighborQueryWithForeignAccount = {
    ...neighborQuery("before", null, null),
    chat: foreignChat,
    anchor: foreignSource,
  };
  const neighborScopeMismatch: LocalOwnerContextResult = {
    ...scope,
    chat: foreignChat,
    requestedThroughSequence: null,
    kind: "local_neighbors",
    status: "scope_mismatch",
    throughSequence: null,
    anchor: foreignSource,
    direction: "before",
  };
  nativeState.response = JSON.stringify(neighborScopeMismatch);
  await expect(
    readLocalConnectorContext(
      connection,
      "account-a",
      neighborQueryWithForeignAccount,
    ),
  ).resolves.toEqual(neighborScopeMismatch);
  expect("rows" in neighborScopeMismatch).toBe(false);
});

test("ID results must echo the request and preserve repeated requested IDs in order", async () => {
  const repeated = { ...source, messageId: "repeat" };
  const sources = [repeated, source, repeated];
  const query = idsQuery(sources);
  const valid = idsResult([
    { requested: repeated, status: "missing" },
    { requested: source, status: "found", row },
    { requested: repeated, status: "unavailable" },
  ]);
  setNativeResponse(valid);
  const result = await readLocalConnectorContext(
    connection,
    "account-a",
    query,
  );
  if (result.kind !== "ids" || result.status !== "ok")
    throw new Error("Expected an OK IDs result");
  expect(
    result.items.map(
      (item: r<(typeof result.items)[number]>) => item.requested.messageId,
    ),
  ).toEqual(["repeat", "message-a", "repeat"]);

  const echoMismatches: unknown[] = [
    { ...valid, connectionId: "f".repeat(48) },
    { ...valid, generation: "e".repeat(48) },
    { ...valid, accountId: "wrong-account" },
    { ...valid, chat: otherChat },
    { ...valid, requestedThroughSequence: "1" },
    neighborResult([], "before", null, "10", null),
  ];
  for (const invalid of echoMismatches) {
    nativeState.response = JSON.stringify(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", query),
    ).rejects.toThrow("Native local context echo mismatch");
  }

  const idMismatches: unknown[] = [
    { ...valid, items: valid.items.slice(1) },
    {
      ...valid,
      items: [
        { requested: source, status: "missing" as const },
        valid.items[0]!,
        valid.items[2]!,
      ],
    },
  ];
  for (const invalid of idMismatches) {
    nativeState.response = JSON.stringify(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", query),
    ).rejects.toThrow("Native local context ID mismatch");
  }
});

test("ID rows must match the chat, requested source, and reply chat", async () => {
  const query = idsQuery([source]);
  const invalidResults: unknown[] = [
    {
      ...idsResult([{ requested: source, status: "found", row }]),
      items: [
        {
          requested: source,
          status: "found",
          row: { ...row, source: { ...source, chat: otherChat } },
        },
      ],
    },
    {
      ...idsResult([{ requested: source, status: "found", row }]),
      items: [
        {
          requested: source,
          status: "found",
          row: {
            ...row,
            replyTo: { chat: otherChat, messageId: "foreign-reply" },
          },
        },
      ],
    },
    {
      ...idsResult([{ requested: source, status: "found", row }]),
      items: [
        {
          requested: source,
          status: "found",
          row: { ...row, sequence: "11" },
        },
      ],
    },
  ];
  for (const invalid of invalidResults) {
    nativeState.response = JSON.stringify(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", query),
    ).rejects.toThrow("Native local context ID mismatch");
  }
});

test("neighbor results bind nullable cursors, echoes, direction, order, and limit", async () => {
  const firstPage = neighborQuery("before", null, null, 2);
  setNativeResponse(
    neighborResult([neighboringRow("9")], "before", null, "10", null),
  );
  const initial = await readLocalConnectorContext(
    connection,
    "account-a",
    firstPage,
  );
  expect(initial).toMatchObject({
    kind: "local_neighbors",
    requestedThroughSequence: null,
    throughSequence: "10",
    nextCursorSequence: null,
  });

  const continued = neighborQuery("before", "10", "10", 2);
  setNativeResponse(
    neighborResult(
      [neighboringRow("9"), neighboringRow("8")],
      "before",
      "10",
      "10",
      "8",
    ),
  );
  await expect(
    readLocalConnectorContext(connection, "account-a", continued),
  ).resolves.toMatchObject({
    rows: [{ sequence: "9" }, { sequence: "8" }],
    nextCursorSequence: "8",
  });

  const badEchoes = [
    {
      ...JSON.parse(nativeState.response),
      anchor: { ...source, partId: "different" },
    },
    { ...JSON.parse(nativeState.response), direction: "after" },
    { ...JSON.parse(nativeState.response), requestedThroughSequence: "9" },
    idsResult([{ requested: source, status: "missing" }], "10", "10"),
  ];
  for (const invalid of badEchoes) {
    nativeState.response = JSON.stringify(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", continued),
    ).rejects.toThrow("Native local context echo mismatch");
  }

  const invalidPages = [
    neighborResult(
      [neighboringRow("8"), neighboringRow("9")],
      "before",
      "10",
      "10",
      "9",
    ),
    neighborResult(
      [neighboringRow("9"), neighboringRow("8"), neighboringRow("7")],
      "before",
      "10",
      "10",
      "7",
    ),
    neighborResult([neighboringRow("9")], "before", "10", "10", "8"),
    neighborResult(
      [{ ...neighboringRow("9"), source }],
      "before",
      "10",
      "10",
      null,
    ),
  ];
  for (const invalid of invalidPages) {
    nativeState.response = JSON.stringify(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", continued),
    ).rejects.toThrow();
  }

  const after = neighborQuery("after", "10", "20", 2);
  setNativeResponse(
    neighborResult(
      [neighboringRow("11"), neighboringRow("12")],
      "after",
      "10",
      "20",
      "12",
    ),
  );
  await expect(
    readLocalConnectorContext(connection, "account-a", after),
  ).resolves.toMatchObject({ rows: [{ sequence: "11" }, { sequence: "12" }] });

  const unsupportedAnchors: LocalContextSource[] = [
    { chat, messageId: "anchor-without-part" },
    { chat, messageId: "anchor-revision-zero", revisionId: "0" },
  ];
  for (const anchor of unsupportedAnchors) {
    const unsupportedAnchorQuery = {
      ...neighborQuery("before", null, null),
      anchor,
    };
    const unsupportedAnchorResult = {
      ...scope,
      requestedThroughSequence: null,
      kind: "local_neighbors",
      status: "ok",
      throughSequence: "10",
      coverage: "local_partial",
      anchor,
      direction: "before",
      rows: [],
      nextCursorSequence: null,
    } satisfies Extract<
      LocalOwnerContextResult,
      { kind: "local_neighbors"; status: "ok" }
    >;
    nativeState.response = JSON.stringify(unsupportedAnchorResult);
    await expect(
      readLocalConnectorContext(
        connection,
        "account-a",
        unsupportedAnchorQuery,
      ),
    ).rejects.toThrow("Native local context anchor mismatch");
  }

  const cursorPastWatermark = neighborQuery("before", "11", "10");
  setNativeResponse(neighborResult([], "before", "11", "10", null));
  await expect(
    readLocalConnectorContext(connection, "account-a", cursorPastWatermark),
  ).rejects.toThrow("Native local context anchor mismatch");
});

test("temporal context variants bind echoes, cursors, row scope, and nanosecond order", async () => {
  const timeRow: LocalContextFound & { sourceTimeOrder: string } = {
    ...row,
    eventSourceTime: "2026-10-02T05:00:00.123456789Z",
    sourceTimeOrder: "2026-10-02T05:00:00.123456789Z",
  };
  const offsetQuery: Extract<LocalOwnerContextQuery, { kind: "local_offset" }> =
    {
      ...scope,
      throughSequence: null,
      kind: "local_offset",
      anchor: source,
      offset: -1,
      limit: 4,
      cursorSequence: null,
    };
  const offsetResult: LocalOwnerContextResult = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_offset",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    anchor: source,
    offset: -1,
    limit: 4,
    requestedCursorSequence: null,
    rows: [neighboringRow("9")],
    nextCursorSequence: null,
  };
  setNativeResponse(offsetResult);
  const offsetActual = await readLocalConnectorContext(
    connection,
    "account-a",
    offsetQuery,
  );
  expect(offsetActual).toEqual(offsetResult);
  nativeState.response = JSON.stringify({ ...offsetResult, offset: 1 });
  await expect(
    readLocalConnectorContext(connection, "account-a", offsetQuery),
  ).rejects.toThrow("Native local context echo mismatch");

  const dateQuery: Extract<LocalOwnerContextQuery, { kind: "local_date" }> = {
    ...scope,
    throughSequence: null,
    kind: "local_date",
    date: "2026-10-02",
    timeZone: "Asia/Kuala_Lumpur",
    limit: 4,
    cursor: null,
  };
  const dateResult: LocalOwnerContextResult = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_date",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    date: "2026-10-02",
    timeZone: "Asia/Kuala_Lumpur",
    limit: 4,
    fromInclusive: "2026-10-01T16:00:00.000000000Z",
    toExclusive: "2026-10-02T16:00:00.000000000Z",
    requestedCursor: null,
    rows: [timeRow],
    nextCursor: null,
  };
  setNativeResponse(dateResult);
  await expect(
    readLocalConnectorContext(connection, "account-a", dateQuery),
  ).resolves.toEqual(dateResult);
  const badTimeRows: LocalOwnerContextResult[] = [
    {
      ...dateResult,
      rows: [{ ...timeRow, sourceTimeOrder: "2026-10-02T05:00:00.123456788Z" }],
    },
    {
      ...dateResult,
      rows: [{ ...timeRow, source: { ...source, chat: otherChat } }],
    },
  ];
  for (const invalid of badTimeRows) {
    setNativeResponse(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", dateQuery),
    ).rejects.toThrow();
  }

  const dateCursor = {
    sourceTimeOrder: timeRow.sourceTimeOrder,
    sequence: timeRow.sequence,
    fromInclusive: dateResult.fromInclusive,
    toExclusive: dateResult.toExclusive,
    date: dateQuery.date,
    timeZone: dateQuery.timeZone,
  };
  const continuedDateQuery = {
    ...dateQuery,
    throughSequence: "10",
    cursor: dateCursor,
  };
  const continuedDateResult: LocalOwnerContextResult = {
    ...dateResult,
    requestedThroughSequence: "10",
    throughSequence: "10",
    requestedCursor: dateCursor,
    rows: [],
  };
  setNativeResponse(continuedDateResult);
  await expect(
    readLocalConnectorContext(connection, "account-a", continuedDateQuery),
  ).resolves.toEqual(continuedDateResult);
  setNativeResponse({
    ...continuedDateResult,
    nextCursor: { ...dateCursor, timeZone: "UTC" },
  });
  await expect(
    readLocalConnectorContext(connection, "account-a", continuedDateQuery),
  ).rejects.toThrow("Native local context cursor mismatch");

  const rangeQuery: Extract<
    LocalOwnerContextQuery,
    { kind: "local_date_range" }
  > = {
    ...scope,
    throughSequence: null,
    kind: "local_date_range",
    fromInclusive: "2026-10-02T00:00:00Z",
    toExclusive: "2026-10-03T00:00:00Z",
    limit: 4,
    cursor: null,
  };
  const rangeResult: LocalOwnerContextResult = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_date_range",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    fromInclusive: "2026-10-02T00:00:00Z",
    toExclusive: "2026-10-03T00:00:00Z",
    limit: 4,
    requestedCursor: null,
    rows: [timeRow],
    nextCursor: null,
  };
  setNativeResponse(rangeResult);
  const rangeActual = await readLocalConnectorContext(
    connection,
    "account-a",
    rangeQuery,
  );
  expect(rangeActual).toEqual(rangeResult);
  const laterNanosecond: LocalContextFound & { sourceTimeOrder: string } = {
    ...timeRow,
    sequence: "9",
    eventSourceTime: "2026-10-02T05:00:00.123456791Z",
    sourceTimeOrder: "2026-10-02T05:00:00.123456791Z",
  };
  setNativeResponse({
    ...rangeResult,
    rows: [laterNanosecond, timeRow],
  });
  await expect(
    readLocalConnectorContext(connection, "account-a", rangeQuery),
  ).rejects.toThrow("Native local context row mismatch");
  setNativeResponse({
    ...rangeResult,
    rows: [{ ...timeRow, sourceTimeOrder: "2026-10-02T05:00:00.12345678Z" }],
  });
  await expect(
    readLocalConnectorContext(connection, "account-a", rangeQuery),
  ).rejects.toThrow("Native local context result invalid");
});

test("all result echoes and the current scope are checked for successful responses", async () => {
  const query = idsQuery([source], "10");
  const valid = idsResult(
    [{ requested: source, status: "found", row }],
    "10",
    "10",
  );
  for (const invalid of [
    { ...valid, chat: { ...chat, network: "instagram" } },
  ]) {
    nativeState.response = JSON.stringify(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", query),
    ).rejects.toThrow("Native local context echo mismatch");
  }
  nativeState.response = JSON.stringify({ ...valid, throughSequence: "11" });
  await expect(
    readLocalConnectorContext(connection, "account-a", query),
  ).rejects.toThrow("Native local context scope mismatch");

  const foreignChat = { ...chat, network: "instagram" as const };
  const foreignSource = { ...source, chat: foreignChat };
  const foreignQuery = {
    ...query,
    chat: foreignChat,
    sources: [foreignSource],
  };
  nativeState.response = JSON.stringify({
    ...valid,
    chat: foreignChat,
    items: [{ requested: foreignSource, status: "missing" }],
  });
  await expect(
    readLocalConnectorContext(connection, "account-a", foreignQuery),
  ).rejects.toThrow("Native local context scope mismatch");
  for (const invalid of [
    { ...valid, version: 2 },
    { ...valid, unexpected: true },
  ]) {
    nativeState.response = JSON.stringify(invalid);
    await expect(
      readLocalConnectorContext(connection, "account-a", query),
    ).rejects.toThrow("Native local context result invalid");
  }
});

test("local search preserves literal query binding and content-free failures", async () => {
  const query: LocalOwnerContextQuery = {
    ...scope,
    throughSequence: null,
    kind: "local_search",
    term: "明",
    matchVersion: "literal_utf8_v1",
    limit: 2,
    cursor: null,
  };
  const nextCursor = {
    chat,
    term: query.term,
    matchVersion: query.matchVersion,
    fromInclusive: null,
    toExclusive: null,
    throughSequence: "10",
    order: "sequence" as const,
    lastSequence: "3",
    lastSourceTimeOrder: null,
  };
  const result: LocalOwnerContextResult = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_search",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    term: query.term,
    matchVersion: query.matchVersion,
    limit: query.limit,
    requestedCursor: null,
    scannedCandidateCount: 3,
    scanComplete: false,
    nextCursor,
    hits: [{ ...row, sequence: "2", text: "明天 meeting" }],
  };
  nativeState.response = JSON.stringify(result);
  const actual = await readLocalConnectorContext(
    connection,
    "account-a",
    query,
  );
  expect(actual).toEqual(result);

  const failure = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    accountId: "account-a",
    chat,
    requestedThroughSequence: null,
    kind: "local_search",
    status: "budget_exceeded",
    throughSequence: null,
  } as const;
  nativeState.response = JSON.stringify(failure);
  await expect(
    readLocalConnectorContext(connection, "account-a", query),
  ).resolves.toEqual(failure);
  expect(JSON.stringify(failure)).not.toContain(query.term);
  expect("hits" in failure).toBe(false);
  expect("requestedCursor" in failure).toBe(false);
});

test("raw oversized native response is rejected before JSON parsing", async () => {
  const oversized = "😀".repeat(16_385);
  expect(oversized.length).toBeLessThanOrEqual(MAX_LOCAL_CONTEXT_RESULT_BYTES);
  expect(new TextEncoder().encode(oversized).byteLength).toBeGreaterThan(
    MAX_LOCAL_CONTEXT_RESULT_BYTES,
  );
  nativeState.response = oversized;
  const originalParse = JSON.parse;
  let parsedOversizedResponse = false;
  JSON.parse = (text: string): unknown => {
    if (text === oversized) parsedOversizedResponse = true;
    return originalParse(text);
  };
  try {
    await expect(
      readLocalConnectorContext(connection, "account-a", idsQuery([source])),
    ).rejects.toThrow("Native local context result invalid");
  } finally {
    JSON.parse = originalParse;
  }
  expect(parsedOversizedResponse).toBe(false);
});
