import "./expo-fetch-mock.js";

import { afterAll, expect, mock, test } from "bun:test";
import {
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  ContextCallIdentity,
  ContextClientFrame,
  type ContextSocketGrant,
  type ContextServerFrame as ContextServerFrameType,
  type LocalOwnerContextResult as LocalOwnerContextResultType,
} from "@common/contracts/context";
import {
  IssueContextTicket,
  ReserveIngestResult,
  type IngestScope,
} from "@common/contracts/control";
import type { LinkedLocalAccount } from "../../../packages/client/messenger/src/connectors/runtime.js";
import type { CookieClient } from "../../../packages/client/messenger/src/data/control.js";
import { realpathSync } from "node:fs";
import { join } from "node:path";

type NativeState = {
  links: number;
  reads: number;
  nativeStarted: (() => void) | null;
  nativeResult: Promise<string> | null;
  releaseNative: (() => void) | null;
};

const nativeState: NativeState = {
  links: 0,
  reads: 0,
  nativeStarted: null,
  nativeResult: null,
  releaseNative: null,
};

await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
    ConnectorRuntime: {
      async readWhatsAppPreparationLink(): Promise<string> {
        nativeState.links++;
        return JSON.stringify({
          version: 1,
          network: "whatsapp",
          connectionId,
          generation,
          accountId,
          linkEpoch:
            linkChangesAfterNative && nativeState.reads > 0
              ? (linkEpochOverride ?? "4".repeat(48))
              : (linkEpochOverride ?? linkEpoch),
        });
      },
      async readLocalContext(): Promise<string> {
        nativeState.reads++;
        nativeState.nativeStarted?.();
        if (nativeState.nativeResult !== null) return nativeState.nativeResult;
        return JSON.stringify(localResult);
      },
    },
  }),
);
await mock.module(
  realpathSync(
    join(
      process.cwd(),
      "packages/client/messenger/node_modules/expo-crypto/build/Crypto.js",
    ),
  ),
  () => ({
    CryptoDigestAlgorithm: { SHA256: "SHA-256" },
    digestStringAsync: (_algorithm: string, text: string): Promise<string> =>
      sha256(text),
  }),
);

const { startOwnerContextResponder } =
  await import("../../../packages/client/messenger/src/data/context.js");

const actorId = "actor-a";
const sessionId = "session-a";
const accountId = "account-a";
const connectionId = "1".repeat(48);
const generation = "2".repeat(48);
const linkEpoch = "3".repeat(48);
const chat = {
  network: "whatsapp",
  accountId,
  conversationId: "chat-a",
} as const;
const scope: IngestScope = {
  actorId,
  sessionId,
  registrationId: "registration-a",
  sourceLinkId: "source-link-a",
  ownerConnectionId: "owner-device-a",
  connectionId,
  connectionGeneration: generation,
  linkEpoch,
  groupId: "group-a",
  chat,
  accessRevision: 4,
  ruleRevision: 5,
  assignmentId: "assignment-a",
  assignmentEpoch: 6,
};
const resource = {
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 1,
};
const reservationResult = ReserveIngestResult.assert({
  kind: "reserved",
  scope,
  resource,
  reservationId: "reservation-a",
  reservationUntil: "2026-10-04T00:00:00Z",
  workerFence: 9,
  workerURL: "wss://worker.example.test/ingest/reservation-a",
});
if (reservationResult.kind !== "reserved")
  throw new Error("Reserved fixture was invalid");
const reservation = reservationResult;
const account: LinkedLocalAccount = {
  accountId,
  connection: {
    version: 1,
    network: "whatsapp",
    connectionId,
    generation,
  },
};
const source = {
  chat,
  messageId: "message-a",
  partId: "part-a",
};
const query = LocalOwnerContextQuery.assert({
  version: 1,
  connectionId,
  generation,
  accountId,
  chat,
  throughSequence: null,
  kind: "ids",
  sources: [source],
});
const localResult: LocalOwnerContextResultType = LocalOwnerContextResult.assert(
  {
    version: 1,
    connectionId,
    generation,
    accountId,
    chat,
    requestedThroughSequence: null,
    kind: "ids",
    status: "ok",
    throughSequence: "8",
    coverage: "local_partial",
    items: [{ requested: source, status: "missing" }],
  },
);
const temporalQuery = LocalOwnerContextQuery.assert({
  version: 1,
  connectionId,
  generation,
  accountId,
  chat,
  throughSequence: null,
  kind: "local_date_range",
  fromInclusive: "2026-10-02T00:00:00Z",
  toExclusive: "2026-10-03T00:00:00Z",
  limit: 4,
  cursor: null,
});
const temporalResult: LocalOwnerContextResultType =
  LocalOwnerContextResult.assert({
    version: 1,
    connectionId,
    generation,
    accountId,
    chat,
    requestedThroughSequence: null,
    kind: "local_date_range",
    status: "ok",
    throughSequence: "8",
    coverage: "local_partial",
    fromInclusive: "2026-10-02T00:00:00Z",
    toExclusive: "2026-10-03T00:00:00Z",
    limit: 4,
    requestedCursor: null,
    rows: [
      {
        status: "found",
        rowKind: "event",
        sequence: "7",
        source: { chat, messageId: "message-time", partId: "part-time" },
        eventSourceTime: "2026-10-02T05:00:00.123456789Z",
        observedAt: null,
        originalMessageAt: null,
        text: "time ordered event",
        mediaPresent: false,
        replyTo: null,
        sourceTimeOrder: "2026-10-02T05:00:00.123456789Z",
      },
    ],
    nextCursor: null,
  });
const searchQuery = LocalOwnerContextQuery.assert({
  version: 1,
  connectionId,
  generation,
  accountId,
  chat,
  throughSequence: null,
  kind: "local_search",
  term: "明",
  matchVersion: "literal_utf8_v1",
  limit: 1,
  cursor: null,
});
const searchResult: LocalOwnerContextResultType =
  LocalOwnerContextResult.assert({
    version: 1,
    connectionId,
    generation,
    accountId,
    chat,
    requestedThroughSequence: null,
    kind: "local_search",
    status: "ok",
    throughSequence: "8",
    coverage: "local_partial",
    term: "明",
    matchVersion: "literal_utf8_v1",
    limit: 1,
    requestedCursor: null,
    scannedCandidateCount: 2,
    scanComplete: false,
    nextCursor: {
      chat,
      term: "明",
      matchVersion: "literal_utf8_v1",
      fromInclusive: null,
      toExclusive: null,
      throughSequence: "8",
      order: "sequence",
      lastSequence: "7",
      lastSourceTimeOrder: null,
    },
    hits: [
      {
        status: "found",
        rowKind: "event",
        sequence: "6",
        source: { chat, messageId: "message-search", partId: "part-search" },
        eventSourceTime: "2026-10-02T05:00:00.123456789Z",
        observedAt: null,
        originalMessageAt: null,
        text: "明天 is literal",
        mediaPresent: false,
        replyTo: null,
      },
    ],
  });
const grant: ContextSocketGrant = {
  scope,
  resource,
  reservationId: reservation.reservationId,
  reservationUntil: reservation.reservationUntil,
  workerFence: reservation.workerFence,
  grantId: "grant-a",
  socketId: "socket-a",
  socketUntil: "2026-10-03T23:59:00Z",
  purpose: "context_read",
};

type FetchObservation = {
  url: string;
  method: string;
  cookie: string | null;
  body: string | null;
};
let fetchCalls: FetchObservation[] = [];
let isCurrent = (): boolean => true;
let linkEpochOverride: string | null = null;
let linkChangesAfterNative = false;
let denyContextCheckNumber: number | null = null;

class ResponderSocket {
  static OPEN = 1;
  readyState = 1;
  onerror: ((event: r<Event>) => void) | null = null;
  onclose: ((event: r<CloseEvent>) => void) | null = null;
  onmessage: ((event: r<MessageEvent>) => void) | null = null;
  sent: string[] = [];
  closeCount = 0;

  constructor(
    readonly url: string,
    readonly protocols: undefined,
    readonly options: r<{ headers: Record<string, string> }>,
  ) {}

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCount++;
    this.readyState = 3;
  }

  receive(frame: unknown): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(frame) }),
    );
  }
}

let lastSocket: ResponderSocket | null = null;
const originalWebSocket = globalThis.WebSocket;
Object.defineProperty(globalThis, "WebSocket", {
  configurable: true,
  value: class extends ResponderSocket {
    constructor(
      url: string,
      protocols: undefined,
      options: r<{ headers: Record<string, string> }>,
    ) {
      super(url, protocols, options);
      lastSocket = this;
    }
  },
});

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (
    input: r<RequestInfo | URL>,
    init?: r<RequestInit>,
  ): Promise<Response> => {
    // native Headers takes a mutable HeadersInit and copies it; this avoids making a mutable copy only for typing
    const w = init as wr.unsafe<typeof init>;
    const headers = new Headers(w?.headers);
    const call: FetchObservation = {
      url: String(input),
      method: init?.method ?? "GET",
      cookie: headers.get("Cookie"),
      body: typeof init?.body === "string" ? init.body : null,
    };
    fetchCalls.push(call);
    if (call.url.endsWith("/v1/me"))
      return Response.json({
        id: actorId,
        name: "Synthetic",
        email: "synthetic@example.test",
      });
    if (call.url.endsWith("/v1/ingest/context-tickets"))
      return Response.json({
        ...reservation,
        workerURL: `${reservation.workerURL}/context`,
        kind: "ticket",
        purpose: "context_read",
        grantId: grant.grantId,
        ticket: "a".repeat(64),
        ticketUntil: "2026-10-03T23:59:00Z",
        remainingMs: 30_000,
      });
    if (call.url.endsWith("/v1/ingest/context-check")) {
      const checkNumber = fetchCalls.filter((entry: r<FetchObservation>) =>
        entry.url.endsWith("/v1/ingest/context-check"),
      ).length;
      if (denyContextCheckNumber === checkNumber)
        return Response.json({ kind: "not_authorized" }, { status: 403 });
      return Response.json({
        kind: "context_call_authorized",
        grant,
        grantId: grant.grantId,
        socketId: grant.socketId,
        callId: "call-a",
        ordinal: 1,
        authorizedAt: "2026-10-03T23:58:00Z",
        expiresAt: "2026-10-03T23:58:05Z",
        remainingMs: 5_000,
      });
    }
    return Response.json({ kind: "not_authorized" }, { status: 403 });
  },
  { preconnect: originalFetch.preconnect },
);

const client: CookieClient = {
  async getCookie(): Promise<string> {
    return "session=synthetic";
  },
};

function reset(): void {
  nativeState.links = 0;
  nativeState.reads = 0;
  nativeState.nativeStarted = null;
  nativeState.nativeResult = null;
  nativeState.releaseNative = null;
  fetchCalls = [];
  lastSocket = null;
  isCurrent = (): boolean => true;
  linkEpochOverride = null;
  linkChangesAfterNative = false;
  denyContextCheckNumber = null;
}

function connect(socket: r<ResponderSocket>): void {
  socket.receive({
    version: 1,
    kind: "context_connected",
    authority: { kind: "context_authorized", grant, remainingMs: 30_000 },
  });
}

async function waitForSocket(): Promise<ResponderSocket> {
  for (let attempt = 0; attempt < 100 && lastSocket === null; attempt++)
    await new Promise<void>((resolve: r<() => void>) => setTimeout(resolve, 1));
  if (lastSocket === null) throw new Error("Responder socket was not opened");
  return lastSocket;
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte: number) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function frameWithDigest(
  request: wr<typeof query | typeof temporalQuery> = query,
): Extract<ContextServerFrameType, { kind: "context_call" }> {
  const frame: Extract<ContextServerFrameType, { kind: "context_call" }> = {
    version: 1,
    kind: "context_call",
    grantId: grant.grantId,
    socketId: grant.socketId,
    callId: "call-a",
    ordinal: 1,
    requestDigest: "d".repeat(64),
    deadlineToken: "deadline-a",
    remainingMs: 5_000,
    query: request,
  };
  return frame;
}

test("owner responder binds the reserved WhatsApp scope and returns only correlated local_partial", async () => {
  reset();
  const controller = new AbortController();
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    controller.signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  expect(socket.url).toBe(
    "wss://worker.example.test/ingest/reservation-a/context",
  );
  expect(socket.options.headers).toEqual({
    Authorization: `Bearer ${"a".repeat(64)}`,
  });
  connect(socket);
  expect(JSON.parse(socket.sent[0] ?? "null")).toEqual({
    version: 1,
    kind: "context_ready",
    grantId: grant.grantId,
    socketId: grant.socketId,
  });
  const digest = await sha256(JSON.stringify(query));
  socket.receive({ ...frameWithDigest(), requestDigest: digest });
  for (let attempt = 0; attempt < 100 && socket.sent.length < 2; attempt++)
    await new Promise<void>((resolve: r<() => void>) => setTimeout(resolve, 1));
  const resultFrame = ContextClientFrame.assert(
    JSON.parse(socket.sent[1] ?? "null"),
  );
  expect(resultFrame).toMatchObject({
    kind: "context_result",
    grantId: grant.grantId,
    socketId: grant.socketId,
    callId: "call-a",
    ordinal: 1,
    requestDigest: digest,
    deadlineToken: "deadline-a",
    result: { coverage: "local_partial" },
  });
  expect(nativeState.links).toBe(4);
  expect(nativeState.reads).toBe(1);
  expect(
    fetchCalls.map((call: r<FetchObservation>) => [
      call.method,
      new URL(call.url).pathname,
    ]),
  ).toEqual([
    ["GET", "/v1/me"],
    ["POST", "/v1/ingest/context-tickets"],
    ["POST", "/v1/ingest/context-check"],
    ["POST", "/v1/ingest/context-check"],
  ]);
  expect(
    fetchCalls.every(
      (call: r<FetchObservation>) => call.cookie === "session=synthetic",
    ),
  ).toBe(true);
  const ticketBody = IssueContextTicket.assert(
    JSON.parse(fetchCalls[1]?.body ?? "null"),
  );
  expect(ticketBody).toMatchObject({
    operationId: "operation-a",
    reservationId: reservation.reservationId,
    purpose: "context_read",
    chat,
  });
  expect(ticketBody.groupId).toBe(scope.groupId);
  expect(ticketBody.assignmentId).toBe(scope.assignmentId);
  const before = ContextCallIdentity.assert(
    JSON.parse(fetchCalls[2]?.body ?? "null"),
  );
  const after = ContextCallIdentity.assert(
    JSON.parse(fetchCalls[3]?.body ?? "null"),
  );
  expect(before).toEqual({
    grantId: grant.grantId,
    socketId: grant.socketId,
    callId: "call-a",
    ordinal: 1,
  });
  expect(after).toEqual(before);
  controller.abort();
  await pending;
});

test("owner responder returns a temporal page only after the connector wrapper validates it", async () => {
  reset();
  nativeState.nativeResult = Promise.resolve(JSON.stringify(temporalResult));
  const controller = new AbortController();
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    controller.signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  connect(socket);
  const digest = await sha256(JSON.stringify(temporalQuery));
  socket.receive({ ...frameWithDigest(temporalQuery), requestDigest: digest });
  for (let attempt = 0; attempt < 100 && socket.sent.length < 2; attempt++)
    await new Promise<void>((resolve: r<() => void>) => setTimeout(resolve, 1));
  if (socket.sent.length < 2)
    throw new Error(
      JSON.stringify({
        reads: nativeState.reads,
        checks: fetchCalls.filter((call: r<FetchObservation>) =>
          call.url.endsWith("/v1/ingest/context-check"),
        ).length,
      }),
    );
  const resultFrame = ContextClientFrame.assert(
    JSON.parse(socket.sent[1] ?? "null"),
  );
  expect(resultFrame).toMatchObject({
    kind: "context_result",
    requestDigest: digest,
    result: {
      kind: "local_date_range",
      rows: [{ sourceTimeOrder: "2026-10-02T05:00:00.123456789Z" }],
    },
  });
  expect(nativeState.reads).toBe(1);
  controller.abort();
  await pending;
});

test("owner responder passes local search through the authorized context call", async () => {
  reset();
  nativeState.nativeResult = Promise.resolve(JSON.stringify(searchResult));
  const controller = new AbortController();
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    controller.signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  connect(socket);
  const digest = await sha256(JSON.stringify(searchQuery));
  socket.receive({ ...frameWithDigest(searchQuery), requestDigest: digest });
  for (let attempt = 0; attempt < 100 && socket.sent.length < 2; attempt++)
    await new Promise<void>((resolve: r<() => void>) => setTimeout(resolve, 1));
  const resultFrame = ContextClientFrame.assert(
    JSON.parse(socket.sent[1] ?? "null"),
  );
  expect(resultFrame).toMatchObject({
    kind: "context_result",
    requestDigest: digest,
    result: {
      kind: "local_search",
      term: "明",
      matchVersion: "literal_utf8_v1",
      scannedCandidateCount: 2,
      scanComplete: false,
      hits: [{ sequence: "6", text: "明天 is literal" }],
    },
  });
  expect(nativeState.reads).toBe(1);
  controller.abort();
  await pending;
});

test("link epoch change before ticket issuance stops before opening a context socket", async () => {
  reset();
  linkEpochOverride = "4".repeat(48);
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    new AbortController().signal,
    isCurrent,
  );
  for (let attempt = 0; attempt < 100 && fetchCalls.length < 1; attempt++)
    await Promise.resolve();
  await expect(pending).rejects.toThrow("Context source changed");
  expect(lastSocket).toBeNull();
  expect(
    fetchCalls.map((call: r<FetchObservation>) => new URL(call.url).pathname),
  ).toEqual(["/v1/me"]);
  expect(nativeState.reads).toBe(0);
});

test("cancellation drains a delayed native read and suppresses its late result", async () => {
  reset();
  let signalNativeStarted!: () => void;
  const nativeStarted = new Promise<void>((resolve: r<() => void>) => {
    signalNativeStarted = resolve;
  });
  let releaseNative!: () => void;
  nativeState.nativeStarted = signalNativeStarted;
  nativeState.nativeResult = new Promise<string>(
    (resolve: r<(value: string) => void>) => {
      releaseNative = () => resolve(JSON.stringify(localResult));
    },
  );
  const controller = new AbortController();
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    controller.signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  connect(socket);
  const digest = await sha256(JSON.stringify(query));
  socket.receive({ ...frameWithDigest(), requestDigest: digest });
  await nativeStarted;
  socket.receive({
    ...frameWithDigest(),
    callId: "call-b",
    ordinal: 2,
    requestDigest: digest,
  });
  let completed = false;
  void pending.then(() => {
    completed = true;
  });
  await Promise.resolve();
  expect(completed).toBe(false);
  expect(nativeState.reads).toBe(1);
  expect(
    socket.sent.map(
      (encoded: r<string>) =>
        ContextClientFrame.assert(JSON.parse(encoded)).kind,
    ),
  ).toEqual(["context_ready"]);
  releaseNative();
  await pending;
  expect(nativeState.reads).toBe(1);
  expect(
    socket.sent.map(
      (encoded: r<string>) =>
        ContextClientFrame.assert(JSON.parse(encoded)).kind,
    ),
  ).toEqual(["context_ready"]);
});

test("cancellation suppresses a delayed temporal page after the native read returns", async () => {
  reset();
  let signalNativeStarted!: () => void;
  const nativeStarted = new Promise<void>((resolve: r<() => void>) => {
    signalNativeStarted = resolve;
  });
  let releaseNative!: () => void;
  nativeState.nativeStarted = signalNativeStarted;
  nativeState.nativeResult = new Promise<string>(
    (resolve: r<(value: string) => void>) => {
      releaseNative = () => resolve(JSON.stringify(temporalResult));
    },
  );
  const controller = new AbortController();
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    controller.signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  connect(socket);
  const digest = await sha256(JSON.stringify(temporalQuery));
  socket.receive({ ...frameWithDigest(temporalQuery), requestDigest: digest });
  await nativeStarted;
  socket.receive({
    ...frameWithDigest(temporalQuery),
    callId: "call-b",
    ordinal: 2,
    requestDigest: digest,
  });
  releaseNative();
  await pending;
  expect(nativeState.reads).toBe(1);
  expect(
    socket.sent.map(
      (encoded: r<string>) =>
        ContextClientFrame.assert(JSON.parse(encoded)).kind,
    ),
  ).toEqual(["context_ready"]);
});

test("post-native cookie authority denial suppresses the local result", async () => {
  reset();
  denyContextCheckNumber = 2;
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    new AbortController().signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  connect(socket);
  const digest = await sha256(JSON.stringify(query));
  socket.receive({ ...frameWithDigest(), requestDigest: digest });
  await pending;
  expect(nativeState.reads).toBe(1);
  expect(
    fetchCalls.filter((call: r<FetchObservation>) =>
      call.url.endsWith("/v1/ingest/context-check"),
    ),
  ).toHaveLength(2);
  expect(
    socket.sent.map(
      (encoded: r<string>) =>
        ContextClientFrame.assert(JSON.parse(encoded)).kind,
    ),
  ).toEqual(["context_ready"]);
});

test("post-native link epoch change suppresses the local result", async () => {
  reset();
  linkChangesAfterNative = true;
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    new AbortController().signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  connect(socket);
  const digest = await sha256(JSON.stringify(query));
  socket.receive({ ...frameWithDigest(), requestDigest: digest });
  await pending;
  expect(nativeState.reads).toBe(1);
  expect(nativeState.links).toBe(3);
  expect(
    socket.sent.map(
      (encoded: r<string>) =>
        ContextClientFrame.assert(JSON.parse(encoded)).kind,
    ),
  ).toEqual(["context_ready"]);
});

test("wrong-endpoint upload frame is rejected without native reads", async () => {
  reset();
  const pending = startOwnerContextResponder(
    client,
    {
      controlOrigin: "https://control.example.test",
      reservation,
      reservationOperationId: "operation-a",
      account,
    },
    new AbortController().signal,
    isCurrent,
  );
  const socket = await waitForSocket();
  socket.receive({ version: 1, kind: "connected", grant });
  await pending;
  expect(nativeState.reads).toBe(0);
  expect(socket.sent).toEqual([]);
});

test("does not accept non-WhatsApp account scope", async () => {
  reset();
  const metaAccount: LinkedLocalAccount = {
    accountId,
    connection: {
      version: 1,
      network: "instagram",
      connectionId,
      generation,
    },
  };
  await expect(
    startOwnerContextResponder(
      client,
      {
        controlOrigin: "https://control.example.test",
        reservation,
        reservationOperationId: "operation-a",
        account: metaAccount,
      },
      new AbortController().signal,
      isCurrent,
    ),
  ).rejects.toThrow("Context account mismatch");
  expect(fetchCalls).toEqual([]);
  expect(nativeState.reads).toBe(0);
});

test("fixture query remains scoped to its captured owner chat", () => {
  expect(LocalOwnerContextQuery.assert(query).chat).toEqual(chat);
  const parsed = LocalOwnerContextResult.assert(localResult);
  expect(
    parsed.kind === "ids" && parsed.status === "ok" ? parsed.coverage : null,
  ).toBe("local_partial");
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    value: originalWebSocket,
  });
});
