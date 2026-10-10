import { expect, test } from "bun:test";
import { Database, existsSync, join, delay, type LocalOwnerContextQuery, IngestClientFrame, MAX_RECEIVED_METADATA_BYTES, MAX_UPLOAD_BATCH_BYTES, MAX_SOURCE_ORIGINAL_REQUEST_BYTES, AdmitFirstOriginal, RecordReceivedManifest, IngestServerFrame, StageAdmission, StageDeclaration, resource, contextRawMarker, tlsServerSocket, nextFrame, gate, within, openSocket, closeSocket, fixture, bodyFor, sendQualifiedBatch, reserveResponse, reserveOverControl, runUploadBuilder, runContextResponder, leaseFrame, scratchCounts, assertContextTransportHasNoPersistence } from "./authenticated-staging.support.js";
import type { ContextOwnedResult, SocketClient, ContextResponderReady, BuilderReport } from "./authenticated-staging.support.js";


test("trusted control HTTPS and worker WSS reserve, reconnect, lease, and stage only temporary bytes", async () => {
  const app = await fixture();
  const reservationId = await reserveOverControl(app);

  const wrongHost = await app.request(
    `${app.workerOrigin.replace("127.0.0.1", "localhost")}/upload`,
    {
      method: "GET",
      redirect: "error",
      cache: "no-store",
    },
  );
  expect(wrongHost.status).toBe(401);

  const firstTicket = await app.issueTicket(reservationId);
  const workerURL = `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`;
  expect(new URL(workerURL).search).toBe("");
  expect(workerURL).not.toContain(firstTicket.ticket);
  const first = tlsServerSocket(workerURL, firstTicket.ticket, app.ca);
  await openSocket(first);
  const connected = IngestServerFrame.assert(await nextFrame(first));
  expect(connected.kind).toBe("connected");
  if (connected.kind !== "connected") throw new Error("WSS did not connect");
  expect(connected.grant.scope.actorId).toBe(app.scope.actorId);
  expect(connected.grant.resource).toEqual(resource);

  const leaseOperation = "integration-lease-operation";
  const firstLeaseResult = nextFrame(first);
  first.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({ kind: "lease", operationId: leaseOperation }),
    ),
  );
  const firstLease = leaseFrame(await firstLeaseResult);

  const consumed = await app.control
    .selectFrom("ingest_tickets")
    .select("consumed_at")
    .where("id", "=", firstTicket.grantId)
    .executeTakeFirstOrThrow();
  expect(consumed.consumed_at).not.toBeNull();

  const secondTicket = await app.issueTicket(reservationId);
  const second = tlsServerSocket(workerURL, secondTicket.ticket, app.ca);
  await openSocket(second);
  const secondConnected = IngestServerFrame.assert(await nextFrame(second));
  expect(secondConnected.kind).toBe("connected");
  if (secondConnected.kind !== "connected")
    throw new Error("WSS reconnect did not connect");
  const replayLeaseResult = nextFrame(second);
  second.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({ kind: "lease", operationId: leaseOperation }),
    ),
  );
  const replayLease = leaseFrame(await replayLeaseResult);
  expect(replayLease.leaseId).toBe(firstLease.leaseId);
  expect(replayLease.generation).toBe(firstLease.generation);

  const capacitySockets: SocketClient[] = [];
  for (let index = 0; index < 2; index++) {
    const ticket = await app.issueTicket(reservationId);
    const client = tlsServerSocket(workerURL, ticket.ticket, app.ca);
    try {
      await openSocket(client);
    } catch {
      throw new Error(`Capacity socket ${index} was rejected`);
    }
    expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
      "connected",
    );
    capacitySockets.push(client);
  }
  const overflowTicket = await app.issueTicket(reservationId);
  const overflow = tlsServerSocket(workerURL, overflowTicket.ticket, app.ca);
  await expect(openSocket(overflow)).rejects.toThrow("WSS handshake failed");
  expect(overflow.socket.readyState).not.toBe(WebSocket.OPEN);
  for (const client of capacitySockets) await closeSocket(client);

  const bytes = bodyFor(app.scope, false);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "integration-stage-operation",
    batchId: "integration-stage-batch",
    leaseId: replayLease.leaseId,
    leaseGeneration: replayLease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: 1,
  });
  const readyResult = nextFrame(second);
  second.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  const ready = IngestServerFrame.assert(await readyResult);
  expect(ready.kind).toBe("ready_for_body");
  if (ready.kind !== "ready_for_body")
    throw new Error("Body admission missing");
  StageAdmission.assert(ready.admission);
  const receivedResult = nextFrame(second);
  second.socket.send(bytes);
  const received = IngestServerFrame.assert(await receivedResult);
  expect(received.kind).toBe("received");
  if (received.kind !== "received")
    throw new Error("Temporary receipt missing");
  expect(received.batchId).toBe(declaration.batchId);
  expect(received.workerFence).toBe(connected.grant.workerFence);
  expect(received).not.toHaveProperty("receiptId");
  expect(received.kind).not.toBe("committed");

  const ownerIdentity = await app.owner
    .selectFrom("tenant_identity")
    .select("database_name")
    .where("id", "=", 1)
    .executeTakeFirstOrThrow();
  const ownerBatch = await app.owner
    .selectFrom("received_batches")
    .selectAll()
    .where("batch_id", "=", declaration.batchId)
    .executeTakeFirstOrThrow();
  expect(ownerBatch).toMatchObject({
    tenant_id: app.scope.actorId,
    database_name: ownerIdentity.database_name,
    reservation_id: connected.grant.reservationId,
    worker_fence: connected.grant.workerFence,
    body_sha256: declaration.bodySha256,
    body_bytes: bytes.byteLength,
    observation_count: 1,
    lease_id: declaration.leaseId,
    lease_generation: declaration.leaseGeneration,
  });
  const ownerMembers = await app.owner
    .selectFrom("received_batch_members")
    .selectAll()
    .where("batch_id", "=", declaration.batchId)
    .orderBy("member_index")
    .execute();
  expect(ownerMembers).toHaveLength(1);
  expect(ownerMembers[0]).toMatchObject({
    tenant_id: app.scope.actorId,
    database_name: ownerIdentity.database_name,
    member_index: 0,
    sequence: "1",
    kind: "message",
    event_id: "event-fixture-1",
    source_payload: JSON.stringify([
      "whatsapp",
      "account-fixture",
      null,
      "chat-fixture",
      "message-fixture-1",
      [0],
      [0],
    ]),
    observed_at: "2026-10-02T11:00:01.000Z",
    source_timestamp: "2026-10-02T11:00:00.000Z",
    original_message_at: null,
  });
  const ownerAttempt = await app.owner
    .selectFrom("received_stage_attempts")
    .selectAll()
    .where("claim_id", "=", ready.admission.claimId)
    .executeTakeFirstOrThrow();
  expect(ownerAttempt).toMatchObject({
    tenant_id: app.scope.actorId,
    database_name: ownerIdentity.database_name,
    batch_id: declaration.batchId,
    grant_id: secondTicket.grantId,
    socket_id: secondConnected.grant.socketId,
    operation_id: declaration.operationId,
  });
  expect(
    JSON.stringify({
      batch: ownerBatch,
      members: ownerMembers,
      attempt: ownerAttempt,
    }),
  ).not.toContain("synthetic raw staging fixture");
  for (const table of [
    "source_refs",
    "source_heads",
    "memory_events",
    "replyable_messages",
    "source_change_intents",
  ] as const) {
    expect(
      await app.owner.selectFrom(table).selectAll().execute(),
    ).toHaveLength(0);
  }

  const scratchPath = join(app.directory, "scratch", "scratch.sqlite");
  const scratch = new Database(scratchPath, { readonly: true, strict: true });
  try {
    const staged = scratch
      .query<
        {
          connection_id: string;
          connection_generation: string;
          raw_body: Uint8Array;
          byte_length: number;
          observation_count: number;
        },
        [string, string]
      >(
        "SELECT connection_id, connection_generation, raw_body, byte_length, observation_count FROM staged_batch_payloads WHERE tenant_id=? AND batch_id=?",
      )
      .get(app.scope.actorId, declaration.batchId);
    expect(staged).not.toBeNull();
    expect(staged?.connection_id).toBe(app.scope.connectionGeneration);
    expect(staged?.connection_generation).toBe(app.scope.connectionGeneration);
    expect(Buffer.from(staged?.raw_body ?? [])).toEqual(Buffer.from(bytes));
    expect(staged?.byte_length).toBe(bytes.byteLength);
    expect(staged?.observation_count).toBe(1);
    const manifest = scratch
      .query<
        {
          chunk_index: number;
          partition_day: string;
          day_basis: string;
          timezone: string;
          first_index: number;
          observation_count: number;
          state: string;
        },
        [string, string]
      >(
        "SELECT chunk_index, partition_day, day_basis, timezone, first_index, observation_count, state FROM staged_batch_manifests WHERE tenant_id=? AND batch_id=?",
      )
      .get(app.scope.actorId, declaration.batchId);
    expect(manifest).toEqual({
      chunk_index: 0,
      partition_day: "2026-10-02",
      day_basis: "provisional_source_timestamp",
      timezone: "UTC",
      first_index: 0,
      observation_count: 1,
      state: "awaiting_normalization",
    });
    const claim = scratch
      .query<
        {
          tenant_id: string;
          batch_id: string;
          reservation_id: string;
          grant_id: string;
          socket_id: string;
          body_bytes: number;
          observation_count: number;
        },
        [string]
      >(
        "SELECT tenant_id, batch_id, reservation_id, grant_id, socket_id, body_bytes, observation_count FROM scratch_stage_claims WHERE id=?",
      )
      .get(ready.admission.claimId);
    expect(claim).toMatchObject({
      tenant_id: app.scope.actorId,
      batch_id: declaration.batchId,
      reservation_id: connected.grant.reservationId,
      grant_id: secondTicket.grantId,
      socket_id: secondConnected.grant.socketId,
      body_bytes: bytes.byteLength,
      observation_count: 1,
    });
    expect(
      scratch
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM scratch_lease_operations",
        )
        .get()?.count,
    ).toBe(1);
  } finally {
    scratch.close();
  }

  const controlStaging = await app.control
    .selectFrom("ingest_stage_admissions")
    .select(["declaration_payload", "grant_payload"])
    .where("reservation_id", "=", reservationId)
    .execute();
  expect(controlStaging).toHaveLength(1);
  expect(JSON.stringify(controlStaging)).not.toContain(
    "synthetic raw staging fixture",
  );
  expect(JSON.parse(controlStaging[0]!.declaration_payload)).toEqual(
    declaration,
  );
  await closeSocket(first);
  await closeSocket(second);
  await app.closeWorker();
  await expect(
    app.request(`${app.workerOrigin}/upload`, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
    }),
  ).rejects.toThrow();
  expect(scratchCounts(app.directory).state).toBe("terminal");
}, 30_000);

test("owner context responder serves bounded query kinds over authenticated TLS without upload persistence", async () => {
  const app = await fixture();
  const { ready, results, report } = await runContextResponder(
    app,
    async (socket: r<ContextResponderReady>) => {
      const chat = {
        network: "whatsapp" as const,
        accountId: socket.scope.chat.accountId,
        conversationId: socket.scope.chat.conversationId,
      };
      const source = {
        chat,
        messageId: "synthetic-context-anchor",
        partId: "context-part",
      };
      const shared = {
        version: 1 as const,
        connectionId: socket.scope.connectionId,
        generation: socket.scope.connectionGeneration,
        accountId: chat.accountId,
        chat,
      };
      const selection = {
        grantId: socket.grantId,
        socketId: socket.socketId,
        scope: socket.scope,
      };
      const requestContext = async (
        query: r<LocalOwnerContextQuery>,
        label: string,
      ): Promise<ContextOwnedResult> => {
        const controller = new AbortController();
        try {
          return await within(
            app.requestOwnerContext(selection, query, controller.signal),
            label,
            7_000,
          );
        } catch (error) {
          controller.abort();
          throw new Error(
            `${error instanceof Error ? error.message : String(error)}; worker RPC paths: ${app.controlRPCPaths.join(",")}`,
          );
        }
      };
      const ids: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: "10",
        kind: "ids",
        sources: [source],
      };
      const neighbors: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: "10",
        kind: "local_neighbors",
        anchor: source,
        direction: "before",
        limit: 2,
        cursorSequence: "10",
      };
      const offset: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_offset",
        anchor: source,
        offset: 1,
        limit: 2,
        cursorSequence: null,
      };
      const date: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_date",
        date: "2026-10-03",
        timeZone: "UTC",
        limit: 1,
        cursor: null,
      };
      const dateRange: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_date_range",
        fromInclusive: "2026-10-03T00:00:00Z",
        toExclusive: "2026-10-04T00:00:00Z",
        limit: 1,
        cursor: null,
      };
      const first = await requestContext(ids, "IDs context request");
      const second = await requestContext(
        neighbors,
        "Neighbor context request",
      );
      const third = await requestContext(offset, "Offset context request");
      const fourth = await requestContext(date, "Date context request");
      const fifth = await requestContext(
        dateRange,
        "Date-range context request",
      );
      const search: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_search",
        term: "明",
        matchVersion: "literal_utf8_v1",
        limit: 1,
        cursor: null,
      };
      const sixth = await requestContext(search, "Literal-search request");
      const rangeResult =
        fifth.kind === "local_partial" &&
        fifth.result.kind === "local_date_range"
          ? fifth.result
          : null;
      let rejected: ContextOwnedResult = { kind: "unavailable" };
      if (rangeResult !== null && rangeResult.nextCursor !== null) {
        const wrongBoundsContinuation: LocalOwnerContextQuery = {
          ...dateRange,
          throughSequence: rangeResult.throughSequence,
          cursor: rangeResult.nextCursor,
        };
        rejected = await requestContext(
          wrongBoundsContinuation,
          "Wrong-bound date-range continuation",
        );
      }
      return [first, second, third, fourth, fifth, sixth, rejected];
    },
  );

  expect(ready.scope.actorId).toBe(app.scope.actorId);
  expect(results).toHaveLength(7);
  expect(results[0]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "ids",
      status: "ok",
      coverage: "local_partial",
      items: [{ status: "found", row: { text: contextRawMarker } }],
    },
  });
  expect(results[1]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_neighbors",
      status: "ok",
      coverage: "local_partial",
      rows: [
        { sequence: "9", text: contextRawMarker },
        { sequence: "8", text: contextRawMarker },
      ],
      nextCursorSequence: "8",
    },
  });
  expect(results[2]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_offset",
      status: "ok",
      offset: 1,
      requestedCursorSequence: null,
      rows: [{ sequence: "6" }, { sequence: "7" }],
      nextCursorSequence: "7",
    },
  });
  expect(results[3]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_date",
      status: "ok",
      date: "2026-10-03",
      timeZone: "UTC",
      fromInclusive: "2026-10-03T00:00:00.000000000Z",
      toExclusive: "2026-10-04T00:00:00.000000000Z",
      rows: [{ sourceTimeOrder: "2026-10-03T09:00:00.000000001Z" }],
    },
  });
  expect(results[4]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_date_range",
      status: "ok",
      requestedCursor: null,
      rows: [{ sourceTimeOrder: "2026-10-03T09:00:00.000000001Z" }],
      nextCursor: {
        fromInclusive: "2026-10-03T00:00:00.000000000Z",
        toExclusive: "2026-10-04T00:00:00.000000000Z",
      },
    },
  });
  expect(results[5]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_search",
      status: "ok",
      term: "明",
      matchVersion: "literal_utf8_v1",
      scannedCandidateCount: 2,
      scanComplete: false,
      hits: [{ sequence: "7", text: "明天 is a literal match" }],
    },
  });
  expect(results[6]).toEqual({ kind: "unavailable" });
  expect(report).toMatchObject({
    outcome: null,
    contextReads: [
      "ids",
      "local_neighbors",
      "local_offset",
      "local_date",
      "local_date_range",
      "local_search",
      "local_date_range",
    ],
    clientFrames: [
      "context_ready",
      "context_result",
      "context_result",
      "context_result",
      "context_result",
      "context_result",
      "context_result",
    ],
  });
  expect(report.linkReads).toBeGreaterThanOrEqual(7);
  await assertContextTransportHasNoPersistence(app, 7);
}, 30_000);

test("assignment revocation after the device result prevents worker acceptance", async () => {
  const recheckGate = gate();
  let intercepted = false;
  const app = await fixture({
    beforeControlRequest(path) {
      if (path === "context-recheck" && !intercepted) {
        intercepted = true;
        return recheckGate.wait();
      }
      return Promise.resolve();
    },
  });
  const { results, report } = await runContextResponder(
    app,
    async (socket: r<ContextResponderReady>) => {
      const chat = {
        network: "whatsapp" as const,
        accountId: socket.scope.chat.accountId,
        conversationId: socket.scope.chat.conversationId,
      };
      const query: LocalOwnerContextQuery = {
        version: 1,
        connectionId: socket.scope.connectionId,
        generation: socket.scope.connectionGeneration,
        accountId: chat.accountId,
        chat,
        throughSequence: "10",
        kind: "ids",
        sources: [
          {
            chat,
            messageId: "synthetic-context-anchor",
            partId: "context-part",
          },
        ],
      };
      const pending = app.requestOwnerContext(
        {
          grantId: socket.grantId,
          socketId: socket.socketId,
          scope: socket.scope,
        },
        query,
        new AbortController().signal,
      );
      await within(recheckGate.entered, "worker context recheck gate", 10_000);
      try {
        const response = await app.request(
          `${app.controlOrigin}/v1/groups/${encodeURIComponent(app.scope.groupId)}/selection`,
          {
            method: "PATCH",
            redirect: "error",
            cache: "no-store",
            headers: {
              cookie: app.scope.cookie,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              operationId: `context-revoke-${crypto.randomUUID()}`,
              expectedRevision: app.scope.ruleRevision,
              remove: [app.scope.chat],
            }),
          },
        );
        expect(response.status).toBe(200);
      } finally {
        recheckGate.release();
      }
      return [await pending];
    },
  );

  expect(intercepted).toBe(true);
  expect(results).toEqual([{ kind: "unavailable" }]);
  expect(JSON.stringify(results)).not.toContain(contextRawMarker);
  expect(report).toMatchObject({ outcome: null, contextReads: ["ids"] });
  await assertContextTransportHasNoPersistence(app, 1);
}, 30_000);

test("source-original admission remains a bounded private control RPC over TLS", async () => {
  const app = await fixture();
  const path = `${app.controlOrigin}/internal/ingest/source-original`;
  const body = AdmitFirstOriginal.assert({
    reservationId: "unknown-reservation",
    grantId: "unknown-grant",
    socketId: "unknown-socket",
    claimId: "unknown-claim",
    batchId: "unknown-batch",
    memberIndex: 99,
    digestVersion: 1,
    semanticDigest: "e".repeat(64),
  });
  const denied = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({ kind: "not_authorized" });

  const cookieIsNotWorkerAuth = await app.request(path, {
    method: "POST",
    headers: {
      cookie: app.scope.cookie,
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  expect(cookieIsNotWorkerAuth.status).toBe(403);
  expect(await cookieIsNotWorkerAuth.json()).toEqual({
    kind: "not_authorized",
  });

  const malformed = await app.request(path, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ...body,
      sourceText: "must not cross the boundary",
    }),
  });
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ kind: "invalid_payload" });

  const unknown = await app.request(path, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  expect(unknown.status).toBe(403);
  const deniedBody = await unknown.json();
  expect(deniedBody).toEqual({ kind: "reservation_unavailable" });
  expect(JSON.stringify(deniedBody)).not.toContain(app.scope.actorId);

  const oversized = await app.request(path, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: `{"padding":"${"x".repeat(MAX_SOURCE_ORIGINAL_REQUEST_BYTES)}"}`,
  });
  expect(oversized.status).toBe(400);
  expect(await oversized.json()).toEqual({ kind: "invalid_payload" });
});

test("worker close waits for the outstanding source admission task", async () => {
  const pending = gate();
  let sourceAdmissionCalls = 0;
  const app = await fixture({
    beforeControlRPC(path: string): Promise<void> {
      if (path !== "source-original") return Promise.resolve();
      sourceAdmissionCalls += 1;
      return sourceAdmissionCalls === 1 ? pending.wait() : Promise.resolve();
    },
  });
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  let closing: Promise<void> | null = null;
  let repeatedClose: Promise<void> | null = null;
  try {
    await openSocket(client);
    expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
      "connected",
    );
    const leaseResult = nextFrame(client);
    client.socket.send(
      JSON.stringify(
        IngestClientFrame.assert({
          kind: "lease",
          operationId: "held-source-task-lease",
        }),
      ),
    );
    const lease = leaseFrame(await leaseResult);
    const observations = [1, 2].map((sequence) => ({
      kind: "message",
      sequence: String(sequence),
      eventId: `event-held-source-${sequence}`,
      source: {
        chat: app.scope.chat,
        messageId: `message-held-source-${sequence}`,
        partId: "",
      },
      senderId: "held-source-sender",
      sourceTimestamp: "2026-10-02T11:00:00.000Z",
      originalMessageAt: "2026-10-02T11:00:00.000Z",
      observedAt: "2026-10-02T11:00:01.000Z",
      text: "held source admission fixture",
    }));
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        version: 2,
        connectionId: app.scope.connectionGeneration,
        connectionGeneration: app.scope.connectionGeneration,
        chat: app.scope.chat,
        after: "0",
        through: "2",
        observations,
      }),
    );
    const bodySha256 = [
      ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    ]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const declaration = StageDeclaration.assert({
      version: 1,
      kind: "declare",
      operationId: "held-source-task-operation",
      batchId: "held-source-task-batch",
      leaseId: lease.leaseId,
      leaseGeneration: lease.generation,
      scopeId: "1",
      windowId: "1",
      windowAfter: "0",
      windowThrough: "2",
      windowIdentityDigest: "b".repeat(64),
      subsetAfter: "0",
      subsetThrough: "2",
      encoderVersion: 1,
      bodySha256,
      bodyBytes: bytes.byteLength,
      observationCount: 2,
    });
    const ready = nextFrame(client);
    client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
    expect(IngestServerFrame.assert(await ready).kind).toBe("ready_for_body");
    const received = nextFrame(client);
    client.socket.send(bytes);
    expect(IngestServerFrame.assert(await received).kind).toBe("received");
    await pending.entered;

    let closed = false;
    closing = app.closeWorker().then(() => {
      closed = true;
    });
    repeatedClose = app.closeWorker();
    await Promise.resolve();
    expect(closed).toBe(false);
    pending.release();
    await Promise.all([closing, repeatedClose]);
    expect(closed).toBe(true);
    expect(sourceAdmissionCalls).toBe(1);
    expect(app.sourceOriginalPayloads).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("source_revision_claims")
        .selectAll()
        .execute(),
    ).toHaveLength(1);
  } finally {
    pending.release();
    await closeSocket(client);
    await app.closeWorker();
  }
});

test("worker coalesces duplicate batches and caps live source tasks at four", async () => {
  const pending = gate();
  let enteredCount = 0;
  let resolveFour: (() => void) | undefined;
  const fourEntered = new Promise<void>((resolve: r<() => void>) => {
    resolveFour = resolve;
  });
  const app = await fixture({
    beforeControlRPC(path: string): Promise<void> {
      if (path !== "source-original") return Promise.resolve();
      enteredCount++;
      if (enteredCount === 4) resolveFour?.();
      return pending.wait();
    },
  });
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  try {
    await openSocket(client);
    expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
      "connected",
    );
    const leaseResult = nextFrame(client);
    client.socket.send(
      JSON.stringify(
        IngestClientFrame.assert({
          kind: "lease",
          operationId: "bounded-source-task-lease",
        }),
      ),
    );
    const lease = leaseFrame(await leaseResult);

    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-1");
    while (app.sourceOriginalPayloads.length < 1) await delay(10);
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-1");
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-2");
    while (app.sourceOriginalPayloads.length < 2) await delay(10);
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-3");
    while (app.sourceOriginalPayloads.length < 3) await delay(10);
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-4");
    await fourEntered;
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-5");
    await delay(20);

    expect(enteredCount).toBe(4);
    expect(app.sourceOriginalPayloads).toHaveLength(4);
    expect(JSON.stringify(app.sourceOriginalPayloads)).not.toContain(
      "bounded synthetic source admission body",
    );
    pending.release();
    await within(
      (async () => {
        while (
          app.controlRPCPaths.filter((path) => path === "source-original")
            .length < 4 ||
          (
            await app.owner
              .selectFrom("source_revision_claims")
              .selectAll()
              .execute()
          ).length < 4
        )
          await delay(10);
      })(),
      "four source tasks to drain",
    );
    await closeSocket(client);
  } finally {
    pending.release();
  }
});

test("uploadPaidChat stops empty and exhausted native inventories before staging", async () => {
  for (const scenario of ["empty", "exhausted"]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toEqual([null]);
    expect(report.connectedSockets).toBe(2);
    expect(
      report.events.some((event) => event.startsWith("client:declare:")),
    ).toBe(false);
    expect(report.events).not.toContain("client:binary");
    expect(
      report.nativeCalls
        .filter(
          (call: r<BuilderReport["nativeCalls"][number]>) =>
            call.method === "readPaidChatUpload",
        )
        .map((call: r<BuilderReport["nativeCalls"][number]>) => call.method),
    ).toEqual(["readPaidChatUpload"]);
    expect(scratchCounts(app.directory)).toMatchObject({
      payloads: 0,
      claims: 0,
    });
    if (scenario === "empty")
      expect(report.results[0]).toMatchObject({ kind: "empty", pending: 1 });
    else expect(report.results[0]).toEqual({ kind: "attempts_exhausted" });
  }
}, 30_000);

test("uploadPaidChat cancellation and late local mismatches do not stage or write back", async () => {
  for (const scenario of ["cancel", "late-invalidated", "mismatch"]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).not.toBeNull();
    expect(
      report.events.some((event) => event.startsWith("client:declare:")),
    ).toBe(false);
    expect(report.events).not.toContain("client:binary");
    expect(
      report.nativeCalls.some(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatUploadResult",
      ),
    ).toBe(false);
    expect(scratchCounts(app.directory)).toMatchObject({
      payloads: 0,
      claims: 0,
    });
  }
}, 30_000);

test("received RPC accepts only bounded strict 403 denial responses", async () => {
  const failures = [
    {
      body: JSON.stringify({ kind: "batch_conflict" }),
      frame: "batch_conflict",
    },
    {
      body: JSON.stringify({ kind: "forged_denial" }),
      frame: "invalid_payload",
    },
    {
      body: `${JSON.stringify({ kind: "batch_conflict", padding: "" }).slice(0, -2)}${"x".repeat(32769)}"}`,
      frame: "invalid_payload",
    },
  ] as const;
  for (const failure of failures) {
    const app = await fixture({
      receivedFailure: { status: 403, body: failure.body },
    });
    const report = await runUploadBuilder(app, "received-denial");
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toBeNull();
    expect(report.results[0]).toMatchObject({ kind: failure.frame });
    expect(report.events).toContain(`server:${failure.frame}`);
    expect(report.events).not.toContain("server:received");
    expect(
      report.nativeCalls.some(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatUploadResult",
      ),
    ).toBe(false);
    expect(app.controlRPCPaths).toContain("received");
    expect(
      await app.owner
        .selectFrom("received_batches")
        .select("batch_id")
        .execute(),
    ).toHaveLength(0);
    expect(scratchCounts(app.directory)).toMatchObject({
      payloads: 1,
      claims: 1,
    });
  }
}, 30_000);

test("near-limit hundred-member batches cross the protected metadata RPC", async () => {
  const app = await fixture();
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  await openSocket(client);
  const connected = IngestServerFrame.assert(await nextFrame(client));
  if (connected.kind !== "connected") throw new Error("WSS did not connect");
  const leaseResult = nextFrame(client);
  client.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({
        kind: "lease",
        operationId: "max-metadata-lease",
      }),
    ),
  );
  const lease = leaseFrame(await leaseResult);
  const sourceTimestamp = "2026-10-02T11:00:00.000Z";
  const observations = Array.from({ length: 100 }, (_, index) => ({
    kind: "message" as const,
    sequence: String(index + 1),
    eventId: `event-${index}`.padEnd(256, "E"),
    source: {
      chat: app.scope.chat,
      messageId: `message-${index}`.padEnd(256, "M"),
      partId: `part-${index}`.padEnd(256, "P"),
    },
    senderId: "RAW_SENDER_SECRET",
    sourceTimestamp,
    originalMessageAt: sourceTimestamp,
    observedAt: "2026-10-02T11:00:01.000Z",
    text: `RAW_TEXT_SECRET${"x".repeat(8500)}`,
  }));
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId: app.scope.connectionGeneration,
      connectionGeneration: app.scope.connectionGeneration,
      chat: app.scope.chat,
      after: "0",
      through: "100",
      observations,
    }),
  );
  expect(bytes.byteLength).toBeGreaterThan(900_000);
  expect(bytes.byteLength).toBeLessThanOrEqual(MAX_UPLOAD_BATCH_BYTES);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "max-metadata-stage",
    batchId: "max-metadata-batch",
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "100",
    windowIdentityDigest: "f".repeat(64),
    subsetAfter: "0",
    subsetThrough: "100",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: observations.length,
  });
  const readyResult = nextFrame(client);
  client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  const ready = IngestServerFrame.assert(await readyResult);
  expect(ready.kind).toBe("ready_for_body");
  if (ready.kind !== "ready_for_body")
    throw new Error("Body admission missing");
  const receivedResult = nextFrame(client);
  client.socket.send(bytes);
  const received = IngestServerFrame.assert(await receivedResult);
  expect(received).toMatchObject({
    kind: "received",
    batchId: declaration.batchId,
    workerFence: connected.grant.workerFence,
  });

  expect(app.receivedMetadataByteLengths).toHaveLength(1);
  const metadataBytes = app.receivedMetadataByteLengths[0]!;
  expect(metadataBytes).toBeGreaterThan(32_768);
  expect(metadataBytes).toBeLessThanOrEqual(MAX_RECEIVED_METADATA_BYTES);
  const metadataPayload = app.receivedMetadataPayloads[0]!;
  expect(metadataPayload).not.toContain("RAW_TEXT_SECRET");
  expect(metadataPayload).not.toContain("RAW_SENDER_SECRET");
  const manifest = RecordReceivedManifest.assert(JSON.parse(metadataPayload));
  expect(manifest.members).toHaveLength(100);
  expect(manifest.members[0]?.sequence).toBe("1");
  expect(manifest.members[0]?.eventId).toBe("event-0".padEnd(256, "E"));
  expect(manifest.members[99]?.sequence).toBe("100");
  expect(manifest.members[99]?.eventId).toBe("event-99".padEnd(256, "E"));

  const ownerRows = await app.owner
    .selectFrom("received_batch_members")
    .selectAll()
    .where("batch_id", "=", declaration.batchId)
    .orderBy("member_index")
    .execute();
  expect(ownerRows).toHaveLength(100);
  expect(
    ownerRows.map((row: r<(typeof ownerRows)[number]>) => row.member_index),
  ).toEqual(Array.from({ length: 100 }, (_, index) => index));
  expect(
    ownerRows.map((row: r<(typeof ownerRows)[number]>) => row.event_id),
  ).toEqual(
    observations.map(
      (observation: r<(typeof observations)[number]>) => observation.eventId,
    ),
  );
  expect(
    ownerRows.map((row: r<(typeof ownerRows)[number]>) => row.source_payload),
  ).toEqual(
    observations.map((observation: r<(typeof observations)[number]>) =>
      JSON.stringify([
        app.scope.chat.network,
        app.scope.chat.accountId,
        null,
        app.scope.chat.conversationId,
        observation.source.messageId,
        [1, observation.source.partId],
        [0],
      ]),
    ),
  );
  expect(JSON.stringify(ownerRows)).not.toContain("RAW_TEXT_SECRET");
  expect(JSON.stringify(ownerRows)).not.toContain("RAW_SENDER_SECRET");
  await closeSocket(client);
}, 30_000);

test("worker close rejects late activation, redeem, and stage callbacks", async () => {
  {
    const activation = gate();
    const app = await fixture({
      beforeControlRPC(path: string): Promise<void> {
        return path === "activation" ? activation.wait() : Promise.resolve();
      },
    });
    const reserve = reserveResponse(app);
    try {
      await activation.entered;
      let closed = false;
      const closing = app.closeWorker().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(closed).toBe(false);
      activation.release();
      await closing;
      const response = await reserve;
      expect(response.status).not.toBe(200);
      expect(existsSync(join(app.directory, "scratch", "scratch.sqlite"))).toBe(
        false,
      );
      expect(
        await app.control
          .selectFrom("ingest_reservations")
          .select("state")
          .executeTakeFirstOrThrow(),
      ).not.toMatchObject({ state: "active" });
    } finally {
      activation.release();
    }
  }

  {
    const redeem = gate();
    const app = await fixture({
      beforeControlRPC(path: string): Promise<void> {
        return path === "redeem" ? redeem.wait() : Promise.resolve();
      },
    });
    const reservationId = await reserveOverControl(app);
    const ticket = await app.issueTicket(reservationId);
    const client = tlsServerSocket(
      `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
      ticket.ticket,
      app.ca,
    );
    const opening = openSocket(client);
    try {
      await redeem.entered;
      let closed = false;
      const closing = app.closeWorker().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(closed).toBe(false);
      redeem.release();
      await closing;
      await expect(opening).rejects.toThrow("WSS handshake failed");
      await delay(25);
      expect(client.queued).not.toContainEqual(
        expect.objectContaining({ kind: "connected" }),
      );
      expect(scratchCounts(app.directory)).toEqual({
        payloads: 0,
        claims: 0,
        state: "terminal",
      });
    } finally {
      redeem.release();
    }
  }

  {
    const staging = gate();
    const app = await fixture({
      beforeControlRPC(path: string): Promise<void> {
        return path === "stage" ? staging.wait() : Promise.resolve();
      },
    });
    const reservationId = await reserveOverControl(app);
    const ticket = await app.issueTicket(reservationId);
    const client = tlsServerSocket(
      `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
      ticket.ticket,
      app.ca,
    );
    try {
      await openSocket(client);
      const connected = IngestServerFrame.assert(await nextFrame(client));
      if (connected.kind !== "connected")
        throw new Error("WSS did not connect");
      const leaseResult = nextFrame(client);
      client.socket.send(
        JSON.stringify(
          IngestClientFrame.assert({
            kind: "lease",
            operationId: "close-race-lease-operation",
          }),
        ),
      );
      const lease = leaseFrame(await leaseResult);
      const bytes = bodyFor(app.scope);
      const declaration = StageDeclaration.assert({
        version: 1,
        kind: "declare",
        operationId: "close-race-stage-operation",
        batchId: "close-race-stage-batch",
        leaseId: lease.leaseId,
        leaseGeneration: lease.generation,
        scopeId: "1",
        windowId: "1",
        windowAfter: "0",
        windowThrough: "1",
        windowIdentityDigest: "b".repeat(64),
        subsetAfter: "0",
        subsetThrough: "1",
        encoderVersion: 1,
        bodySha256: "0".repeat(64),
        bodyBytes: bytes.byteLength,
        observationCount: 1,
      });
      client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
      await staging.entered;
      let closed = false;
      const closing = app.closeWorker().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(closed).toBe(false);
      staging.release();
      await closing;
      await closeSocket(client);
      await delay(25);
      expect(client.queued).not.toContainEqual(
        expect.objectContaining({ kind: "ready_for_body" }),
      );
      expect(client.queued).not.toContainEqual(
        expect.objectContaining({ kind: "received" }),
      );
      expect(app.controlRPCPaths).not.toContain("received");
      expect(
        await app.owner
          .selectFrom("received_batches")
          .select("batch_id")
          .execute(),
      ).toHaveLength(0);
      expect(scratchCounts(app.directory)).toEqual({
        payloads: 0,
        claims: 0,
        state: "terminal",
      });
    } finally {
      staging.release();
    }
  }
}, 30_000);

test("worker close after body declaration preserves no staged bytes", async () => {
  const app = await fixture();
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  await openSocket(client);
  expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
    "connected",
  );
  const leaseResult = nextFrame(client);
  client.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({
        kind: "lease",
        operationId: "declared-body-close-lease",
      }),
    ),
  );
  const lease = leaseFrame(await leaseResult);
  const bytes = bodyFor(app.scope);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "declared-body-close-stage",
    batchId: "declared-body-close-batch",
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "c".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: 1,
  });
  const readyResult = nextFrame(client);
  client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  expect(IngestServerFrame.assert(await readyResult).kind).toBe(
    "ready_for_body",
  );
  await app.closeWorker();
  await closeSocket(client);
  expect(scratchCounts(app.directory)).toEqual({
    payloads: 0,
    claims: 0,
    state: "terminal",
  });
  expect(app.controlRPCPaths).not.toContain("received");
  expect(
    await app.owner.selectFrom("received_batches").select("batch_id").execute(),
  ).toHaveLength(0);
}, 30_000);

test("worker close after owner commit preserves inert metadata without a received frame", async () => {
  const publication = gate();
  const app = await fixture({
    beforeControlRPC(path: string): Promise<void> {
      return path === "received" ? publication.wait() : Promise.resolve();
    },
  });
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  await openSocket(client);
  expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
    "connected",
  );
  const leaseResult = nextFrame(client);
  client.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({
        kind: "lease",
        operationId: "owner-close-race-lease",
      }),
    ),
  );
  const lease = leaseFrame(await leaseResult);
  const bytes = bodyFor(app.scope, false);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "owner-close-race-stage",
    batchId: "owner-close-race-batch",
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "d".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: 1,
  });
  const readyResult = nextFrame(client);
  client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  const ready = IngestServerFrame.assert(await readyResult);
  expect(ready.kind).toBe("ready_for_body");
  if (ready.kind !== "ready_for_body")
    throw new Error("Body admission missing");
  client.socket.send(bytes);
  await publication.entered;
  expect(
    await app.owner.selectFrom("received_batches").select("batch_id").execute(),
  ).toHaveLength(1);

  try {
    let closed = false;
    const closing = app.closeWorker().then(() => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);
    publication.release();
    await closing;
    await closeSocket(client);
    await delay(25);
    expect(client.queued).not.toContainEqual(
      expect.objectContaining({ kind: "received" }),
    );
    expect(app.controlRPCPaths).toContain("received");
    expect(scratchCounts(app.directory).state).toBe("terminal");
    expect(
      await app.owner
        .selectFrom("received_stage_attempts")
        .select("claim_id")
        .execute(),
    ).toHaveLength(1);
  } finally {
    publication.release();
  }
}, 30_000);
