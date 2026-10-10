// Legacy received-only uploads, reconnects and RPC expiry retain real deadline waits; removed at P3-08.
import { expect, test } from "bun:test";
import { Database, join, delay, IngestClientFrame, IngestServerFrame, StageDeclaration, tlsServerSocket, nextFrame, sourceFreezeGate, within, openSocket, fixture, bodyFor, reserveOverControl, runUploadBuilder, leaseFrame } from "./authenticated-staging.support.js";
import type { BuilderReport } from "./authenticated-staging.support.js";


test("uploadPaidChat drives real control HTTPS and WSS through native receipt writeback", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "success");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "1",
    pending: 0,
    deferred: 0,
    selectedTarget: {
      chat: app.scope.chat,
      messageId: "builder-message-1",
      partId: "",
    },
    batchId: "builder-batch-1",
    bodySha256: expect.any(String),
  });
  expect(report.connectedSockets).toBe(2);
  expect(report.events).toContain("http:/v1/ingest/context-tickets:200");
  expect(report.events).toContain("server:context_connected");
  expect(report.events).toContain("client:context_ready");
  expect(
    report.nativeCalls.some(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "readWhatsAppPreparationLink",
    ),
  ).toBe(true);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(
    report.events.some((event) => event.startsWith("client:declare:")),
  ).toBe(true);
  expect(
    report.events.find((event) => event.startsWith("client:declare:")),
  ).toContain("builder-batch-1");
  expect(report.events).toContain("server:ready_for_body");
  expect(report.events).toContain("client:binary");
  expect(report.events).toContain("server:received");
  expect(
    report.nativeCalls
      .filter((call: r<BuilderReport["nativeCalls"][number]>) =>
        ["readPaidChatUpload", "recordPaidChatUploadResult"].includes(
          call.method,
        ),
      )
      .map((call: r<BuilderReport["nativeCalls"][number]>) => call.method),
  ).toEqual(["readPaidChatUpload", "recordPaidChatUploadResult"]);
  const uploadRead = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  const uploadWriteback = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "recordPaidChatUploadResult",
  );
  expect(uploadRead?.args.slice(0, 2)).toEqual([
    app.scope.connectionGeneration,
    app.scope.connectionGeneration,
  ]);
  expect(uploadRead?.args[2]).toMatchObject({
    controlOrigin: app.controlOrigin,
    actorId: app.scope.actorId,
    installationId: app.scope.installationId,
    registrationId: app.scope.registrationId,
    sourceLinkId: app.scope.sourceLinkId,
    ownerConnectionId: app.scope.ownerConnectionId,
    connectionId: app.scope.connectionGeneration,
    network: "whatsapp",
    accountId: app.scope.chat.accountId,
    linkEpoch: app.scope.linkEpoch,
    groupId: app.scope.groupId,
    portalId: app.scope.chat.conversationId,
    accessRevision: app.scope.accessRevision,
    ruleRevision: app.scope.ruleRevision,
    selectionMode: app.scope.selectionMode,
    assignmentId: app.scope.assignmentId,
    assignmentEpoch: app.scope.assignmentEpoch,
  });
  expect(uploadRead?.args.slice(3, 5)).toEqual(["1", "0"]);
  expect(uploadRead?.args[5]).toMatchObject({
    version: 1,
    sessionId: app.scope.sessionId,
    reservationId: expect.any(String),
    grantId: expect.any(String),
    socketId: expect.any(String),
    leaseId: expect.any(String),
    leaseGeneration: 1,
    workerFence: 1,
  });
  expect(uploadWriteback?.args[2]).toEqual(uploadRead?.args[2]);
  expect(uploadWriteback?.args[3]).toBe("builder-batch-1");
  expect(uploadWriteback?.args[5]).toEqual(uploadRead?.args[5]);
  expect(uploadWriteback?.args.at(-1)).toEqual({ kind: "received" });
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("state")
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ state: "active" });
  expect(
    await app.control
      .selectFrom("ingest_tickets")
      .select("consumed_at")
      .executeTakeFirstOrThrow(),
  ).not.toMatchObject({ consumed_at: null });
  const payload = await app.control
    .selectFrom("ingest_stage_admissions")
    .select(["id", "declaration_payload", "grant_payload"])
    .executeTakeFirstOrThrow();
  expect(payload.declaration_payload).toContain("builder-batch-1");
  expect(payload.declaration_payload).not.toContain(
    "synthetic builder upload payload",
  );
  const scratch = new Database(
    join(app.directory, "scratch", "scratch.sqlite"),
    {
      readonly: true,
      strict: true,
    },
  );
  try {
    const staged = scratch
      .query<{ raw_body: Uint8Array; state: string }, [string, string]>(
        "SELECT payload.raw_body, manifest.state FROM staged_batch_payloads AS payload JOIN staged_batch_manifests AS manifest ON manifest.tenant_id=payload.tenant_id AND manifest.batch_id=payload.batch_id WHERE payload.tenant_id=? AND payload.batch_id=?",
      )
      .get(app.scope.actorId, "builder-batch-1");
    expect(staged?.state).toBe("awaiting_normalization");
    const encoded = Buffer.from(staged?.raw_body ?? []).toString("utf8");
    expect(encoded).toContain("synthetic builder upload payload");
    expect(JSON.parse(encoded)).toMatchObject({
      connectionId: app.scope.connectionGeneration,
      connectionGeneration: app.scope.connectionGeneration,
      chat: app.scope.chat,
      through: "1",
    });
  } finally {
    scratch.close();
  }
}, 60_000);

test("TLS and WSS admit two source originals under the unchanged frozen scope", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "two-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "2",
  });

  await within(
    (async () => {
      while (
        app.sourceOriginalPayloads.length < 2 ||
        app.controlRPCPaths.filter((path) => path === "source-original")
          .length < 2 ||
        (
          await app.owner
            .selectFrom("source_revision_claims")
            .selectAll()
            .execute()
        ).length < 2
      )
        await delay(10);
    })(),
    "two source-original admissions",
  );
  expect(
    app.controlRPCPaths.filter((path) => path === "source-original"),
  ).toHaveLength(2);
  const payloads: Array<Record<string, unknown>> =
    app.sourceOriginalPayloads.map(
      (payload: r<string>) => JSON.parse(payload) as Record<string, unknown>,
    );
  expect(
    payloads.map((payload: r<Record<string, unknown>>) => payload.memberIndex),
  ).toEqual([0, 1]);
  expect(
    payloads.every(
      (payload: r<Record<string, unknown>>) => payload.digestVersion === 1,
    ),
  ).toBe(true);
  expect(JSON.stringify(payloads)).not.toContain(
    "synthetic builder upload payload",
  );
  expect(JSON.stringify(payloads)).not.toContain("builder-sender");
  expect(
    await app.owner
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(2);
  expect(
    await app.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .execute(),
  ).toEqual([{ state: "settled" }, { state: "settled" }]);
  const revisions = await app.control
    .selectFrom("paid_groups")
    .select(["access_revision", "source_cache_revision"])
    .where("id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  expect(revisions.access_revision).toBe(app.scope.accessRevision);
  expect(revisions.source_cache_revision).toBe(2);
}, 60_000);

test("TLS and WSS persist member 99 from a qualified 100-member batch", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "hundred-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "100",
  });

  await within(
    (async () => {
      while (
        app.sourceOriginalPayloads.length < 100 ||
        (
          await app.owner
            .selectFrom("source_admission_observations")
            .selectAll()
            .execute()
        ).length < 100
      )
        await delay(10);
    })(),
    "100 source-original admissions",
    30_000,
  );
  const payloads: Array<Record<string, unknown>> =
    app.sourceOriginalPayloads.map(
      (payload: r<string>) => JSON.parse(payload) as Record<string, unknown>,
    );
  expect(payloads).toHaveLength(100);
  expect(
    payloads.map((payload: r<Record<string, unknown>>) => payload.memberIndex),
  ).toEqual(Array.from({ length: 100 }, (_, index) => index));
  expect(payloads.at(-1)).toMatchObject({
    memberIndex: 99,
    batchId: "builder-batch-1",
  });
  expect(
    await app.owner
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(100);
  expect(
    await app.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .execute(),
  ).toHaveLength(100);
}, 60_000);

test("source admission RPC expiry leaves the pending driver call fenced from publication", async () => {
  const pending = sourceFreezeGate();
  const app = await fixture({
    ownerPlugin: pending.plugin,
    beforeControlRPC(path: string): Promise<void> {
      if (path === "received") pending.arm();
      return Promise.resolve();
    },
  });
  try {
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
          operationId: "timeout-source-lease",
        }),
      ),
    );
    const lease = leaseFrame(await leaseResult);
    const bytes = bodyFor(app.scope);
    const declaration = StageDeclaration.assert({
      version: 1,
      kind: "declare",
      operationId: "timeout-source-operation",
      batchId: "timeout-source-batch",
      leaseId: lease.leaseId,
      leaseGeneration: lease.generation,
      scopeId: "1",
      windowId: "1",
      windowAfter: "0",
      windowThrough: "1",
      windowIdentityDigest: "f".repeat(64),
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
    const ready = nextFrame(client);
    client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
    expect(IngestServerFrame.assert(await ready).kind).toBe("ready_for_body");
    const received = nextFrame(client);
    client.socket.send(bytes);
    expect(IngestServerFrame.assert(await received).kind).toBe("received");
    await pending.entered;
    await delay(5100);
    pending.release();

    await within(
      (async () => {
        while (
          (
            await app.owner
              .selectFrom("source_admission_proposals")
              .selectAll()
              .execute()
          ).length === 0
        )
          await delay(10);
      })(),
      "pending source proposal completion",
    );
    expect(app.controlRPCPaths).not.toContain("source-original");
    expect(
      await app.owner
        .selectFrom("source_revision_claims")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await app.owner.selectFrom("source_change_intents").selectAll().execute(),
    ).toEqual([]);
    expect(
      await app.control
        .selectFrom("source_cache_barriers")
        .selectAll()
        .execute(),
    ).toEqual([]);
    await app.closeWorker();
  } finally {
    pending.release();
  }
}, 15_000);

// The staging fixture has no terminal completion producer; each successful
// retry may wait the unchanged 30-second socket/lease deadline after received.
test("uploadPaidChat reconnects explicitly with the original lease operation and batch", async () => {
  for (const scenario of [
    "lost-lease",
    "lost-ready_for_body",
    "lost-received",
  ]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toHaveLength(2);
    expect(report.errors[0]).not.toBeNull();
    expect(report.errors[1]).toBeNull();
    expect(report.socketsAfterFirst).toBe(2);
    expect(report.connectedSockets).toBe(4);
    expect(report.results[1]).toMatchObject({
      kind: "received",
      subsetThrough: "1",
    });
    const leaseOperations = report.events.filter((event) =>
      event.startsWith("client:lease:"),
    );
    expect(leaseOperations).toHaveLength(2);
    expect(leaseOperations[1]).toBe(leaseOperations[0]);
    expect(report.events).not.toContain("client:release");
    if (scenario !== "lost-lease")
      expect(
        report.events.filter(
          (event) => event === "native:batch:builder-batch-1",
        ),
      ).toHaveLength(2);
    expect(
      report.nativeCalls.filter(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatUploadResult",
      ),
    ).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("received_batches")
        .select("batch_id")
        .execute(),
    ).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("received_batch_members")
        .select("batch_id")
        .execute(),
    ).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("received_stage_attempts")
        .select("claim_id")
        .execute(),
    ).toHaveLength(scenario === "lost-received" ? 2 : 1);
  }
}, 120_000);
