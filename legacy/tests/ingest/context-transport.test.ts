import { makeTempDir } from "../../../tests/support/tmp.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import {
  ContextCallAuthorization,
  ContextCallSettlement,
  ContextClientFrame,
  ContextServerFrame,
  ContextSocketAuthority,
  ContextSocketGrant,
  ContextSocketSelection,
  LocalContextSource,
  LocalOwnerContextQuery,
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_RESULT_BYTES,
  type LocalOwnerContextQuery as LocalQuery,
  type LocalOwnerContextResult,
} from "@telephone/contracts/context";
import { IngestResource, type IngestScope } from "@telephone/contracts/control";
import {
  IngestActivation,
  IngestDenial,
  IngestSocketGrant,
} from "@telephone/contracts/ingest";
import type { IngestConfig } from "../../packages/ingest/src/config.js";
import { createIngestServer } from "../../packages/ingest/src/server.js";

// Worker-layer tests use a fake protected-control RPC. They prove the worker
// lifetime/protocol only; they do not prove control authorization or native source reads.

interface Gate {
  entered: Promise<void>;
  wait(): Promise<void>;
  release(): void;
}

interface RpcCall {
  path: string;
  body: Record<string, unknown>;
  signal: AbortSignal | null;
}

interface Peer {
  socket: WebSocket;
  queued: unknown[];
  waiters: Array<(value: unknown) => void>;
  closed: Promise<void>;
}

interface TestSocketConstructor {
  new (
    url: string,
    options: r<{ headers: Record<string, string>; tls: { ca: string } }>,
  ): WebSocket;
}

interface ContextConnection {
  peer: Peer;
  grant: ContextSocketGrant;
  selection: ReturnType<typeof ContextSocketSelection.assert>;
}

interface WorkerFixture {
  directory: string;
  scratchDirectory: string;
  worker: ReturnType<typeof createIngestServer>;
  ca: string;
  origin: string;
  calls: RpcCall[];
  peers: Peer[];
  hook: ((call: r<RpcCall>) => Promise<Response | undefined>) | null;
  socketRemainingMs: number;
  callRemainingMs: number;
  nextOrdinal: number;
  contextTicket: string;
  uploadTicket: string;
  scope: IngestScope;
}

const resource = IngestResource.assert({
  slotId: "context-slot",
  workerId: "context-worker",
  machineId: "context-machine",
  volumeId: "context-volume",
  resourceGeneration: 1,
});
const scope = {
  actorId: "context-owner",
  sessionId: "context-session",
  registrationId: "context-registration",
  sourceLinkId: "context-source-link",
  ownerConnectionId: "context-owner-connection",
  connectionId: "a".repeat(48),
  connectionGeneration: "b".repeat(48),
  linkEpoch: "c".repeat(48),
  groupId: "context-group",
  chat: {
    network: "whatsapp" as const,
    accountId: "context-account",
    conversationId: "context-chat",
  },
  accessRevision: 2,
  ruleRevision: 3,
  assignmentId: "context-assignment",
  assignmentEpoch: 4,
};
const contextTicket = createHash("sha256")
  .update("context-ticket")
  .digest("hex");
const uploadTicket = createHash("sha256").update("upload-ticket").digest("hex");
const workerCredential = createHash("sha256")
  .update("worker-credential")
  .digest("hex");
const contextPath = "/upload/context";

let tlsDirectory = "";
let tlsCertPath = "";
let tlsKeyPath = "";
let ca = "";
let current: WorkerFixture | null = null;

beforeAll(async () => {
  tlsDirectory = await makeTempDir("telephone-context-transport-tls-");
  tlsCertPath = join(tlsDirectory, "server.pem");
  tlsKeyPath = join(tlsDirectory, "server-key.pem");
  execFileSync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-keyout",
    tlsKeyPath,
    "-out",
    tlsCertPath,
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
  ]);
  ca = readFileSync(tlsCertPath, "utf8");
});

afterAll(() => {
  if (tlsDirectory !== "")
    rmSync(tlsDirectory, { recursive: true, force: true });
});

function gate(): Gate {
  let signalEntered: () => void = () => {};
  let releaseWaiting: () => void = () => {};
  const entered = new Promise<void>((resolve: r<() => void>) => {
    signalEntered = resolve;
  });
  const waiting = new Promise<void>((resolve: r<() => void>) => {
    releaseWaiting = resolve;
  });
  return {
    entered,
    wait(): Promise<void> {
      signalEntered();
      return waiting;
    },
    release(): void {
      releaseWaiting();
    },
  };
}

async function freePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>(
    (resolve: r<() => void>, reject: r<(reason: unknown) => void>) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    },
  );
  const address = listener.address();
  if (address === null || typeof address === "string")
    throw new Error("Context worker port unavailable");
  await new Promise<void>(
    (resolve: r<() => void>, reject: r<(reason: unknown) => void>) =>
      listener.close((error: r<Error> | undefined) =>
        error === undefined ? resolve() : reject(error),
      ),
  );
  return address.port;
}

function jsonResponse(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

function socketGrant(
  grantId: r<string>,
  socketId: r<string>,
): ContextSocketGrant {
  return ContextSocketGrant.assert({
    scope,
    resource,
    reservationId: "context-reservation",
    reservationUntil: "2026-10-03T16:00:00.000Z",
    workerFence: 7,
    grantId,
    socketId,
    socketUntil: "2026-10-03T15:30:00.000Z",
    purpose: "context_read",
  });
}

function authority(grant: r<ContextSocketGrant>, remainingMs: number) {
  return ContextSocketAuthority.assert({
    kind: "context_authorized",
    grant,
    remainingMs,
  });
}

function localQuery(overrides: r<Partial<LocalQuery>> = {}): LocalQuery {
  const chat = scope.chat;
  return LocalOwnerContextQuery.assert({
    version: 1,
    connectionId: scope.connectionId,
    generation: scope.connectionGeneration,
    accountId: scope.chat.accountId,
    chat,
    throughSequence: null,
    kind: "ids",
    sources: [{ chat, messageId: "context-message", partId: "" }],
    ...overrides,
  });
}

function localResult(
  query: r<LocalQuery>,
): Extract<LocalOwnerContextResult, { kind: "ids"; status: "ok" }> {
  if (query.kind !== "ids") throw new Error("Test query must request IDs");
  return {
    version: 1,
    connectionId: query.connectionId,
    generation: query.generation,
    accountId: query.accountId,
    chat: query.chat,
    requestedThroughSequence: query.throughSequence,
    kind: "ids",
    status: "ok",
    throughSequence: "0",
    coverage: "local_partial",
    items: query.sources.map((requested: r<LocalContextSource>) => ({
      requested,
      status: "missing",
    })),
  };
}

beforeEach(async () => {
  const directory = await makeTempDir("telephone-context-transport-");
  const scratchDirectory = join(directory, "scratch");
  mkdirSync(scratchDirectory);
  const port = await freePort();
  const fixture: WorkerFixture = {
    directory,
    scratchDirectory,
    worker: undefined as unknown as WorkerFixture["worker"],
    ca,
    origin: `https://127.0.0.1:${port}`,
    calls: [],
    peers: [],
    hook: null,
    socketRemainingMs: 30_000,
    callRemainingMs: 5_000,
    nextOrdinal: 0,
    contextTicket,
    uploadTicket,
    scope,
  };
  const config: IngestConfig = {
    resource,
    credential: workerCredential,
    controlOrigin: `https://localhost:${port + 1}`,
    workerOrigin: fixture.origin,
    wssPath: "/upload",
    scratchDirectory,
    bindHost: "127.0.0.1",
    tlsCertPath,
    tlsKeyPath,
    port,
  };
  const request = async (
    url: string,
    init: re<RequestInit>,
  ): Promise<Response> => {
    const path = new URL(url).pathname.slice("/internal/ingest/".length);
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    const call: RpcCall = {
      path,
      body,
      signal: init.signal instanceof AbortSignal ? init.signal : null,
    };
    fixture.calls.push(call);
    const overridden = await fixture.hook?.(call);
    if (overridden !== undefined) return overridden;

    if (path === "activation") {
      return jsonResponse(
        IngestActivation.assert({
          kind: "activation",
          resource,
          reservationId: "context-reservation",
          tenantId: scope.actorId,
          workerFence: 7,
          reservationUntil: "2026-10-03T16:00:00.000Z",
          remainingMs: 120_000,
        }),
      );
    }
    if (path === "context-redeem") {
      if (body.ticket !== fixture.contextTicket)
        return jsonResponse(
          IngestDenial.assert({ kind: "not_authorized" }),
          401,
        );
      const grant = socketGrant("context-grant-1", "context-socket-1");
      return jsonResponse(authority(grant, fixture.socketRemainingMs));
    }
    if (path === "context-socket") {
      return jsonResponse(
        authority(
          socketGrant(String(body.grantId), String(body.socketId)),
          fixture.socketRemainingMs,
        ),
      );
    }
    if (path === "context-call") {
      fixture.nextOrdinal += 1;
      return jsonResponse(
        ContextCallAuthorization.assert({
          kind: "context_call_authorized",
          grantId: String(body.grantId),
          socketId: String(body.socketId),
          callId: String(body.callId),
          ordinal: fixture.nextOrdinal,
          grant: socketGrant(String(body.grantId), String(body.socketId)),
          authorizedAt: "2026-10-03T15:00:00.000Z",
          expiresAt: "2026-10-03T15:00:05.000Z",
          remainingMs: fixture.callRemainingMs,
        }),
      );
    }
    if (path === "context-recheck") {
      return jsonResponse(
        ContextCallSettlement.assert({
          kind: "context_settled",
          grantId: String(body.grantId),
          socketId: String(body.socketId),
          callId: String(body.callId),
          ordinal: Number(body.ordinal),
          grant: socketGrant(String(body.grantId), String(body.socketId)),
          remainingMs: 5_000,
        }),
      );
    }
    if (path === "context-close") {
      return jsonResponse({
        kind: "context_closed",
        grantId: String(body.grantId),
        socketId: String(body.socketId),
      });
    }
    if (path === "redeem") {
      if (body.ticket !== fixture.uploadTicket)
        return jsonResponse(
          IngestDenial.assert({ kind: "not_authorized" }),
          401,
        );
      return jsonResponse(
        IngestSocketGrant.assert({
          scope,
          resource,
          reservationId: "context-reservation",
          reservationUntil: "2026-10-03T16:00:00.000Z",
          workerFence: 7,
          grantId: "upload-grant-1",
          socketId: "upload-socket-1",
          socketUntil: "2026-10-03T15:30:00.000Z",
        }),
      );
    }
    if (path === "socket")
      return jsonResponse(
        IngestSocketGrant.assert({
          scope,
          resource,
          reservationId: "context-reservation",
          reservationUntil: "2026-10-03T16:00:00.000Z",
          workerFence: 7,
          grantId: String(body.grantId),
          socketId: String(body.socketId),
          socketUntil: "2026-10-03T15:30:00.000Z",
        }),
      );
    return jsonResponse(IngestDenial.assert({ kind: "not_authorized" }), 401);
  };
  fixture.worker = createIngestServer(config, request);
  current = fixture;

  const activation = await fetch(`${fixture.origin}/internal/activate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${workerCredential}` },
    body: JSON.stringify({
      reservationId: "context-reservation",
      workerFence: 7,
    }),
    tls: { ca },
  } as RequestInit & { tls: { ca: string } });
  expect(activation.status).toBe(200);
});

afterEach(async () => {
  const fixture = current;
  current = null;
  if (fixture === null) return;
  await fixture.worker.close();
  for (const peer of fixture.peers) {
    if (peer.socket.readyState < WebSocket.CLOSING) peer.socket.close();
  }
  rmSync(fixture.directory, { recursive: true, force: true });
});

function peerFor(
  fixture: wr<WorkerFixture>,
  ticket: r<string>,
  path = contextPath,
): Peer {
  const Socket = WebSocket as unknown as TestSocketConstructor;
  const socket = new Socket(
    `wss://127.0.0.1:${fixture.worker.server.port}${path}`,
    {
      headers: { Authorization: `Bearer ${ticket}` },
      tls: { ca: fixture.ca },
    },
  );
  let resolveClosed: r<() => void> = () => {};
  const peer: Peer = {
    socket,
    queued: [],
    waiters: [],
    closed: new Promise<void>((resolve: r<() => void>) => {
      resolveClosed = resolve;
    }),
  };
  socket.addEventListener("message", (event: r<MessageEvent>) => {
    const message = JSON.parse(String(event.data)) as unknown;
    const waiter = peer.waiters.shift();
    if (waiter === undefined) peer.queued.push(message);
    else waiter(message);
  });
  socket.addEventListener("close", resolveClosed, { once: true });
  fixture.peers.push(peer);
  return peer;
}

async function openPeer(peer: r<Peer>): Promise<void> {
  await Promise.race([
    new Promise<void>(
      (resolve: r<() => void>, reject: r<(reason: unknown) => void>) => {
        peer.socket.addEventListener("open", () => resolve(), { once: true });
        peer.socket.addEventListener(
          "error",
          () => reject(new Error("WSS open rejected")),
          {
            once: true,
          },
        );
      },
    ),
    new Promise<never>(
      (
        _resolve: r<(value: never) => void>,
        reject: r<(reason: unknown) => void>,
      ) => setTimeout(() => reject(new Error("WSS open timed out")), 2000),
    ),
  ]);
}

async function nextMessage(peer: wr<Peer>): Promise<unknown> {
  const queued = peer.queued.shift();
  if (queued !== undefined) return queued;
  return Promise.race([
    new Promise<unknown>((resolve: r<(value: unknown) => void>) =>
      peer.waiters.push(resolve),
    ),
    new Promise<never>(
      (
        _resolve: r<(value: never) => void>,
        reject: r<(reason: unknown) => void>,
      ) => setTimeout(() => reject(new Error("WSS frame timed out")), 2000),
    ),
  ]);
}

async function openContext(
  fixture: wr<WorkerFixture>,
): Promise<ContextConnection> {
  const peer = peerFor(fixture, fixture.contextTicket);
  await openPeer(peer);
  const connected = ContextServerFrame.assert(await nextMessage(peer));
  if (connected.kind !== "context_connected")
    throw new Error("Context socket did not connect");
  const grant = connected.authority.grant;
  peer.socket.send(
    JSON.stringify({
      version: 1,
      kind: "context_ready",
      grantId: grant.grantId,
      socketId: grant.socketId,
    }),
  );
  return {
    peer,
    grant,
    selection: ContextSocketSelection.assert({
      grantId: grant.grantId,
      socketId: grant.socketId,
      scope: grant.scope,
    }),
  };
}

function sendResult(
  connection: r<ContextConnection>,
  call: r<
    Extract<
      ReturnType<typeof ContextServerFrame.assert>,
      { kind: "context_call" }
    >
  >,
  query: r<LocalQuery>,
  overrides: r<Record<string, unknown>> = {},
): void {
  connection.peer.socket.send(
    JSON.stringify({
      version: 1,
      kind: "context_result",
      grantId: call.grantId,
      socketId: call.socketId,
      callId: call.callId,
      ordinal: call.ordinal,
      requestDigest: call.requestDigest,
      deadlineToken: call.deadlineToken,
      result: localResult(query),
      ...overrides,
    }),
  );
}

function scratchCounts(fixture: r<WorkerFixture>): Record<string, number> {
  const db = new Database(join(fixture.scratchDirectory, "scratch.sqlite"), {
    readonly: true,
    strict: true,
  });
  try {
    const count = (table: string): number =>
      db
        .query<{ count: number }, []>(`SELECT count(*) AS count FROM ${table}`)
        .get()?.count ?? -1;
    return {
      leases: count("chat_upload_leases"),
      leaseOperations: count("scratch_lease_operations"),
      admissions: count("scratch_stage_claims"),
      batches: count("admitted_batches"),
      payloads: count("staged_batch_payloads"),
      manifests: count("staged_batch_manifests"),
    };
  } finally {
    db.close();
  }
}

function expectNoUploadOrJobEffects(fixture: r<WorkerFixture>): void {
  expect(fixture.calls.map((call: r<RpcCall>) => call.path)).not.toContain(
    "stage",
  );
  expect(fixture.calls.map((call: r<RpcCall>) => call.path)).not.toContain(
    "received",
  );
  expect(fixture.calls.map((call: r<RpcCall>) => call.path)).not.toContain(
    "source-original",
  );
  expect(fixture.calls.map((call: r<RpcCall>) => call.path)).not.toContain(
    "lease",
  );
  for (const call of fixture.calls) {
    expect(call.body).not.toHaveProperty("query");
    expect(call.body).not.toHaveProperty("sources");
    expect(JSON.stringify(call.body)).not.toContain("context-message");
  }
  expect(scratchCounts(fixture)).toEqual({
    leases: 0,
    leaseOperations: 0,
    admissions: 0,
    batches: 0,
    payloads: 0,
    manifests: 0,
  });
}

test("worker TLS context round trip owns one exact partial result without upload effects", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const query = localQuery();
  const abort = new AbortController();
  const operation = fixture.worker.requestOwnerContext(
    connection.selection,
    query,
    abort.signal,
  );
  const call = ContextServerFrame.assert(await nextMessage(connection.peer));
  expect(call.kind).toBe("context_call");
  if (call.kind !== "context_call") throw new Error("Context call missing");
  expect(call.query).toEqual(query);
  expect(call.ordinal).toBe(1);
  expect(Buffer.byteLength(JSON.stringify(call), "utf8")).toBeLessThanOrEqual(
    MAX_CONTEXT_CALL_BYTES,
  );
  const authorization = fixture.calls.find(
    (entry: r<RpcCall>) => entry.path === "context-call",
  );
  expect(authorization?.body.requestEnvelopeBytes).toBeLessThanOrEqual(
    MAX_CONTEXT_CALL_BYTES,
  );
  const validatedResult = localResult(call.query);
  sendResult(connection, call, call.query, { result: validatedResult });
  expect(await operation).toEqual({
    kind: "local_partial",
    result: validatedResult,
    proof: {
      grantId: call.grantId,
      socketId: call.socketId,
      callId: call.callId,
      ordinal: call.ordinal,
      requestDigest: createHash("sha256")
        .update(JSON.stringify(call.query))
        .digest("hex"),
      resultDigest: createHash("sha256")
        .update(JSON.stringify(validatedResult))
        .digest("hex"),
    },
  });
  expect(fixture.calls.map((entry: r<RpcCall>) => entry.path)).toContain(
    "context-recheck",
  );
  expectNoUploadOrJobEffects(fixture);
});

test("pending identity is installed before authorization awaits and only one call is active", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const held = gate();
  fixture.hook = async (call: r<RpcCall>) => {
    if (call.path === "context-socket") await held.wait();
    return undefined;
  };
  const first = fixture.worker.requestOwnerContext(
    connection.selection,
    localQuery(),
    new AbortController().signal,
  );
  await held.entered;
  await expect(
    fixture.worker.requestOwnerContext(
      connection.selection,
      localQuery(),
      new AbortController().signal,
    ),
  ).resolves.toEqual({ kind: "unavailable" });
  expect(
    fixture.calls.filter((call: r<RpcCall>) => call.path === "context-call"),
  ).toHaveLength(0);
  held.release();
  const call = ContextServerFrame.assert(await nextMessage(connection.peer));
  if (call.kind !== "context_call") throw new Error("Context call missing");
  sendResult(connection, call, call.query);
  await expect(first).resolves.toMatchObject({ kind: "local_partial" });
  expectNoUploadOrJobEffects(fixture);
});

test("context and upload tickets cannot redeem at the opposite socket endpoint", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const wrongUpload = peerFor(fixture, fixture.contextTicket, "/upload");
  await expect(openPeer(wrongUpload)).rejects.toThrow("WSS open rejected");
  const wrongContext = peerFor(fixture, fixture.uploadTicket, contextPath);
  await expect(openPeer(wrongContext)).rejects.toThrow("WSS open rejected");
  expect(fixture.calls.map((call: r<RpcCall>) => call.path)).toContain(
    "redeem",
  );
  expect(fixture.calls.map((call: r<RpcCall>) => call.path)).toContain(
    "context-redeem",
  );
  expectNoUploadOrJobEffects(fixture);
});

test("context results with wrong call correlation or causal echoes close without settlement", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const mutations: Array<
    (frame: r<Record<string, unknown>>) => Record<string, unknown>
  > = [
    (frame: r<Record<string, unknown>>) => ({ ...frame, callId: "wrong-call" }),
    (frame: r<Record<string, unknown>>) => ({
      ...frame,
      ordinal: Number(frame.ordinal) + 1,
    }),
    (frame: r<Record<string, unknown>>) => ({
      ...frame,
      requestDigest: "f".repeat(64),
    }),
    (frame: r<Record<string, unknown>>) => ({
      ...frame,
      deadlineToken: "wrong-deadline",
    }),
    (frame: r<Record<string, unknown>>) => ({
      ...frame,
      grantId: "wrong-grant",
    }),
    (frame: r<Record<string, unknown>>) => ({
      ...frame,
      socketId: "wrong-socket",
    }),
  ];
  for (const mutate of mutations) {
    const connection = await openContext(fixture);
    const query = localQuery();
    const operation = fixture.worker.requestOwnerContext(
      connection.selection,
      query,
      new AbortController().signal,
    );
    const call = ContextServerFrame.assert(await nextMessage(connection.peer));
    if (call.kind !== "context_call") throw new Error("Context call missing");
    const frame = {
      version: 1,
      kind: "context_result",
      grantId: call.grantId,
      socketId: call.socketId,
      callId: call.callId,
      ordinal: call.ordinal,
      requestDigest: call.requestDigest,
      deadlineToken: call.deadlineToken,
      result: localResult(query),
    };
    connection.peer.socket.send(JSON.stringify(mutate(frame)));
    await expect(operation).resolves.toEqual({ kind: "unavailable" });
    expect(
      fixture.calls.some(
        (entry: r<RpcCall>) => entry.path === "context-recheck",
      ),
    ).toBe(false);
  }
  expectNoUploadOrJobEffects(fixture);
});

test("causally foreign local result is rejected before post-result authority check", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const query = localQuery();
  const operation = fixture.worker.requestOwnerContext(
    connection.selection,
    query,
    new AbortController().signal,
  );
  const call = ContextServerFrame.assert(await nextMessage(connection.peer));
  if (call.kind !== "context_call") throw new Error("Context call missing");
  sendResult(connection, call, query, {
    result: { ...localResult(query), connectionId: "foreign-connection" },
  });
  await expect(operation).resolves.toEqual({ kind: "unavailable" });
  expect(
    fixture.calls.some((entry: r<RpcCall>) => entry.path === "context-recheck"),
  ).toBe(false);
  expectNoUploadOrJobEffects(fixture);
});

test("oversized response envelope is rejected before control settlement", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const query = localQuery();
  const operation = fixture.worker.requestOwnerContext(
    connection.selection,
    query,
    new AbortController().signal,
  );
  const call = ContextServerFrame.assert(await nextMessage(connection.peer));
  if (call.kind !== "context_call") throw new Error("Context call missing");
  connection.peer.socket.send("x".repeat(MAX_CONTEXT_RESULT_BYTES + 1));
  await expect(operation).resolves.toEqual({ kind: "unavailable" });
  expect(
    fixture.calls.some((entry: r<RpcCall>) => entry.path === "context-recheck"),
  ).toBe(false);
  expectNoUploadOrJobEffects(fixture);
});

test("late result after caller cancellation cannot produce an owned result", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const query = localQuery();
  const abort = new AbortController();
  const operation = fixture.worker.requestOwnerContext(
    connection.selection,
    query,
    abort.signal,
  );
  const call = ContextServerFrame.assert(await nextMessage(connection.peer));
  if (call.kind !== "context_call") throw new Error("Context call missing");
  abort.abort();
  connection.peer.socket.send(
    JSON.stringify({
      version: 1,
      kind: "context_result",
      grantId: call.grantId,
      socketId: call.socketId,
      callId: call.callId,
      ordinal: call.ordinal,
      requestDigest: call.requestDigest,
      deadlineToken: call.deadlineToken,
      result: localResult(query),
    }),
  );
  await expect(operation).resolves.toEqual({ kind: "cancelled" });
  expect(
    fixture.calls.some((entry: r<RpcCall>) => entry.path === "context-recheck"),
  ).toBe(false);
  expectNoUploadOrJobEffects(fixture);
});

test("delayed authorization with a short remaining deadline never dispatches a context frame", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const held = gate();
  fixture.hook = async (call: r<RpcCall>) => {
    if (call.path === "context-call") await held.wait();
    return undefined;
  };
  fixture.callRemainingMs = 1;
  const operation = fixture.worker.requestOwnerContext(
    connection.selection,
    localQuery(),
    new AbortController().signal,
  );
  await held.entered;
  await new Promise<void>((resolve: r<() => void>) => setTimeout(resolve, 10));
  held.release();
  await expect(operation).resolves.toEqual({ kind: "unavailable" });
  expect(
    connection.peer.queued.some(
      (frame: unknown) =>
        typeof frame === "object" &&
        frame !== null &&
        (frame as { kind?: string }).kind === "context_call",
    ),
  ).toBe(false);
  expectNoUploadOrJobEffects(fixture);
});

test("cancel and concurrent close wait for both the underlying fetch and body reader drain", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const fetchGate = gate();
  const bodyCancelGate = gate();
  fixture.hook = async (call: r<RpcCall>) => {
    if (call.path !== "context-socket") return undefined;
    await fetchGate.wait();
    const body = new ReadableStream<Uint8Array>({
      start(controller: wr<ReadableStreamDefaultController<Uint8Array>>) {
        controller.enqueue(
          new TextEncoder().encode(
            JSON.stringify(authority(connection.grant, 30_000)),
          ),
        );
      },
      async cancel() {
        await bodyCancelGate.wait();
      },
    });
    return new Response(body, { status: 200 });
  };
  const abort = new AbortController();
  let operationSettled = false;
  const operation = fixture.worker
    .requestOwnerContext(connection.selection, localQuery(), abort.signal)
    .finally(() => {
      operationSettled = true;
    });
  await fetchGate.entered;
  abort.abort();
  let closeSettled = false;
  const rawClose = fixture.worker.close();
  const firstClose = rawClose.finally(() => {
    closeSettled = true;
  });
  const secondClose = fixture.worker.close();
  expect(secondClose).toBe(rawClose);
  await new Promise<void>((resolve: r<() => void>) => setTimeout(resolve, 10));
  expect(operationSettled).toBe(false);
  expect(closeSettled).toBe(false);
  fetchGate.release();
  await bodyCancelGate.entered;
  expect(operationSettled).toBe(false);
  expect(closeSettled).toBe(false);
  bodyCancelGate.release();
  await expect(operation).resolves.toEqual({ kind: "cancelled" });
  await firstClose;
  expect(closeSettled).toBe(true);
  expect(fixture.calls.map((call: r<RpcCall>) => call.path)).not.toContain(
    "lease",
  );
});

test("duplicate response during gated postcheck cannot resolve success", async () => {
  const fixture = current;
  if (fixture === null) throw new Error("Worker fixture missing");
  const connection = await openContext(fixture);
  const recheckGate = gate();
  fixture.hook = async (call: r<RpcCall>) => {
    if (call.path === "context-recheck") await recheckGate.wait();
    return undefined;
  };
  const query = localQuery();
  const operation = fixture.worker.requestOwnerContext(
    connection.selection,
    query,
    new AbortController().signal,
  );
  const call = ContextServerFrame.assert(await nextMessage(connection.peer));
  if (call.kind !== "context_call") throw new Error("Context call missing");
  sendResult(connection, call, query);
  await recheckGate.entered;
  sendResult(connection, call, query);
  await connection.peer.closed;
  recheckGate.release();
  await expect(operation).resolves.toEqual({ kind: "unavailable" });
  expectNoUploadOrJobEffects(fixture);
});
