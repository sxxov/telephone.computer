// Legacy upload, socket and owner-lease expiry tests retain real 30/120-second waits; removed at P3-08.
import { expect, test } from "bun:test";
import { Database, createHash, existsSync, readFileSync, join, delay, CreatePaidGroupResult, RegisterIngestSourceLinkResult, ReserveIngest, LocalPaidPreparationScope, LocalPaidUploadTransport, MemoryExtractionMaterial, ReadCommonSuggestion, ReadCommonSuggestionResult, LookupIngestTerminal, MAX_OBSERVED_GROUP_MATERIAL_BYTES, MAX_OBSERVED_READ_BYTES, type Transaction, IngestRecycleManager, readPlannedLocalBatchEvidence, resource, rpcSecret, fixture, runUploadBuilder, prepareKnownUnresolvedUpload, runGoStoreFixture, preparePlannedLocalUpgrade, runPlannedUpgradeCoordinatorLoss } from "./observed-work-path.support.js";
import type { TenantSchema, TestScope, BuilderReport } from "./observed-work-path.support.js";


test("keeps known replyability before suggestion reservation for an unresolved upload", async () => {
  const interceptedKinds: string[] = [];
  const app = await fixture({
    actualChildLifecycle: true,
    beforeObservedWorkRequest: async (kind) => {
      if (kind !== "group_material" || interceptedKinds.length !== 0)
        return undefined;
      interceptedKinds.push(kind);
      return Response.json({ kind: "pending" });
    },
  });
  await prepareKnownUnresolvedUpload(app);
  expect(interceptedKinds).toEqual(["group_material"]);
}, 120_000);

test("continues the exact saved upload after clean replacement and acknowledges its original terminal", async () => {
  const groupMaterialRequests: string[] = [];
  const app = await fixture({
    actualChildLifecycle: true,
    beforeObservedWorkRequest: async (kind) => {
      if (kind === "group_material") {
        groupMaterialRequests.push(kind);
        return groupMaterialRequests.length === 1
          ? Response.json({ kind: "pending" })
          : undefined;
      }
      if (kind.startsWith("continue_")) groupMaterialRequests.push(kind);
      return undefined;
    },
  });
  const unresolved = await prepareKnownUnresolvedUpload(app);
  expect(groupMaterialRequests).toEqual(["group_material"]);
  const initialUploadEvent = unresolved.report.events.find((event: r<string>) =>
    event.startsWith("native:upload-result:"),
  );
  if (initialUploadEvent === undefined)
    throw new Error("Original native upload body is missing");
  const initialUpload = JSON.parse(
    initialUploadEvent.slice("native:upload-result:".length),
  ) as {
    batchId: string;
    bodyJson: string;
    bodySha256: string;
    bodyBytes: number;
    windowId: string;
    windowIdentityDigest: string;
    subsetAfter: string;
    subsetThrough: string;
  };
  const extractionAttemptsBefore = await app.owner
    .selectFrom("extraction_attempts")
    .selectAll()
    .execute();
  const classificationAttemptsBefore = await app.owner
    .selectFrom("classification_attempts")
    .selectAll()
    .execute();
  const savedRead = runGoStoreFixture(unresolved.report, {
    mode: "saved_upload",
    path: unresolved.report.databasePath,
    controlOrigin: app.controlOrigin,
    actorId: app.scope.actorId,
    installationId: app.scope.installationId,
    batchId: unresolved.batchId,
    generation: app.scope.connectionGeneration,
  }) as {
    evidenceBoundary: string;
    currentGeneration: string;
    saved: {
      kind: string;
      batchId: string;
      bodyJson: string;
      bodySha256: string;
      bodyBytes: number;
      windowId: string;
      windowIdentityDigest: string;
      subsetAfter: string;
      subsetThrough: string;
      originalGeneration: string;
      memberDigest: string;
      originalTransport: {
        reservationId: string;
        workerFence: number;
      };
      lookup: { batchId: string; bodySha256: string };
    };
  };
  expect(savedRead.evidenceBoundary).toBe("offline_store");
  expect(savedRead.currentGeneration).toBe(app.scope.connectionGeneration);
  expect(savedRead.saved).toMatchObject({
    kind: "saved_ready",
    batchId: unresolved.batchId,
    bodySha256: unresolved.bodySha256,
    subsetAfter: "0",
    subsetThrough: "1",
    lookup: {
      batchId: unresolved.batchId,
      bodySha256: unresolved.bodySha256,
    },
  });
  expect(savedRead.saved.bodyJson).toBe(initialUpload.bodyJson);
  expect(savedRead.saved.bodySha256).toBe(initialUpload.bodySha256);
  expect(savedRead.saved.bodyBytes).toBe(initialUpload.bodyBytes);
  expect(savedRead.saved.windowId).toBe(initialUpload.windowId);
  expect(savedRead.saved.windowIdentityDigest).toBe(
    initialUpload.windowIdentityDigest,
  );
  expect(savedRead.saved.subsetAfter).toBe(initialUpload.subsetAfter);
  expect(savedRead.saved.subsetThrough).toBe(initialUpload.subsetThrough);
  expect(savedRead.saved.memberDigest).toMatch(/^[0-9a-f]{64}$/);
  const savedBody = JSON.parse(savedRead.saved.bodyJson) as {
    version: number;
    connectionGeneration: string;
    observations: unknown[];
  };
  expect(savedBody.version).toBe(2);
  expect(savedBody.connectionGeneration).toBe(
    savedRead.saved.originalGeneration,
  );
  expect(savedBody.observations).toHaveLength(1);
  expect(Buffer.byteLength(savedRead.saved.bodyJson)).toBe(
    savedRead.saved.bodyBytes,
  );

  const lifecycleOwner = app.localLifecycle;
  if (lifecycleOwner === null)
    throw new Error("Actual child lifecycle owner is missing");
  const oldDirectories = lifecycleOwner.ownedDirectories();
  const oldReservations = await app.control
    .selectFrom("ingest_reservations")
    .selectAll()
    .where("tenant_id", "=", app.scope.actorId)
    .where("state", "=", "active")
    .execute();
  expect(oldReservations).toHaveLength(1);
  const oldReservation = oldReservations[0]!;
  if (oldReservation.worker_fence === null)
    throw new Error("Old upload reservation has no worker fence");
  const manager = new IngestRecycleManager(
    app.control,
    app.service,
    lifecycleOwner.lifecycle,
    rpcSecret,
  );
  const replacement = await app.service.requestReplacement(
    {
      reservationId: oldReservation.id,
      tenantId: app.scope.actorId,
      resource,
      workerFence: oldReservation.worker_fence,
    },
    "completed",
  );
  if (replacement.kind !== "requested")
    throw new Error("Old upload replacement was not requested");
  expect(await manager.runReplacement(replacement.replacementId)).toEqual({
    kind: "complete",
  });
  expect(oldDirectories).toHaveLength(1);
  expect(existsSync(oldDirectories[0]!)).toBe(false);
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("state")
      .where("id", "=", oldReservation.id)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "retired" });
  await manager.close();
  const reopened = await app.reopenService();
  const freshScope = {
    ...app.scope,
    cookie: app.secondCookie,
    sessionId: app.secondSessionId,
  };
  const continued = await runUploadBuilder(app, "continue-saved-upload", {
    databasePath: unresolved.report.databasePath,
    scope: freshScope,
  });
  expect(continued.errors).toEqual([null]);
  expect(continued.results[0]).toMatchObject({
    kind: "saved_upload_committed",
    batchId: unresolved.batchId,
    bodySha256: unresolved.bodySha256,
    subsetThrough: "1",
  });
  expect(continued.events).toContain("native:saved-upload:saved_ready");
  expect(
    continued.events.some((event: r<string>) =>
      event.startsWith("client:continue_admitted_batch:"),
    ),
  ).toBe(true);
  expect(continued.events).toContain("server:ready_for_saved_body");
  expect(continued.events).toContain(
    `client:binary:${savedRead.saved.bodySha256}:${savedRead.saved.bodyBytes}`,
  );
  expect(groupMaterialRequests).toContain("group_material");
  expect(
    groupMaterialRequests.some((kind: r<string>) =>
      kind.startsWith("continue_"),
    ),
  ).toBe(true);
  expect(continued.connectedSockets).toBe(2);
  expect(continued.events).toContain("server:context_connected");
  expect(continued.events).toContain("client:context_ready");
  expect(
    Number(
      readFileSync(
        join(app.directory, "synthetic-model-call-count.txt"),
        "utf8",
      ),
    ),
  ).toBe(3);
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select(["attempt_id"])
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select(["id", "group_id", "target_key"])
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.owner.selectFrom("extraction_attempts").selectAll().execute(),
  ).toEqual(extractionAttemptsBefore);
  expect(
    await app.owner.selectFrom("classification_attempts").selectAll().execute(),
  ).toEqual(classificationAttemptsBefore);
  const continuationSockets = await app.owner
    .selectFrom("received_batch_continuation_sockets")
    .select(["continuation_id", "grant_id", "socket_id"])
    .execute();
  const continuations = await app.owner
    .selectFrom("received_batch_continuations")
    .select([
      "continuation_id",
      "batch_id",
      "body_sha256",
      "window_identity_digest",
      "reservation_id",
      "original_worker_fence",
      "execution_reservation_id",
      "execution_worker_fence",
    ])
    .execute();
  const continuationProofs = await app.owner
    .selectFrom("received_batch_continuation_context_proofs")
    .select(["continuation_id", "grant_id", "socket_id", "proof_digest"])
    .execute();
  expect(continuationSockets).toHaveLength(1);
  expect(continuations).toHaveLength(1);
  expect(continuations[0]).toMatchObject({
    continuation_id: continuationSockets[0]?.continuation_id,
    batch_id: unresolved.batchId,
    body_sha256: savedRead.saved.bodySha256,
    window_identity_digest: savedRead.saved.windowIdentityDigest,
    reservation_id: savedRead.saved.originalTransport.reservationId,
  });
  const continuedRead = continued.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  if (continuedRead === undefined)
    throw new Error("Continuation did not read the new reservation upload");
  const newTransport = continuedRead.args[5] as {
    sessionId: string;
    reservationId: string;
    workerFence: number;
  };
  expect(newTransport).toMatchObject({ sessionId: app.secondSessionId });
  expect(newTransport.reservationId).not.toBe(
    savedRead.saved.originalTransport.reservationId,
  );
  expect(newTransport.workerFence).toBeGreaterThan(
    savedRead.saved.originalTransport.workerFence,
  );
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "resource_generation"])
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    state: "active",
    resource_generation: resource.resourceGeneration + 1,
  });
  expect(continuations[0]?.execution_reservation_id).toBe(
    newTransport.reservationId,
  );
  expect(continuations[0]?.execution_worker_fence).toBe(
    newTransport.workerFence,
  );
  expect(continuationProofs).toHaveLength(1);
  expect(continuationProofs[0]).toMatchObject({
    continuation_id: continuationSockets[0]?.continuation_id,
    grant_id: continuationSockets[0]?.grant_id,
    socket_id: continuationSockets[0]?.socket_id,
  });
  expect(continuationProofs[0]?.proof_digest).toMatch(/^[0-9a-f]{64}$/);
  const terminalAcks = continued.nativeCalls.filter(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "recordPaidChatTerminal",
  );
  expect(terminalAcks).toHaveLength(1);
  const ackLookup = terminalAcks[0]?.args[5];
  const ackTerminal = terminalAcks[0]?.args[6];
  expect(ackLookup).toMatchObject({
    batchId: unresolved.batchId,
    bodySha256: unresolved.bodySha256,
  });
  expect(ackTerminal).toMatchObject({ kind: "committed" });
  const acceptance = await app.control
    .selectFrom("batch_terminal_acceptances")
    .selectAll()
    .where("owner_tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", unresolved.batchId)
    .executeTakeFirstOrThrow();
  const received = await app.owner
    .selectFrom("received_batches")
    .select(["window_id", "window_identity_digest", "body_sha256"])
    .where("tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", unresolved.batchId)
    .executeTakeFirstOrThrow();
  expect(received.body_sha256).toBe(savedRead.saved.bodySha256);
  const lookup = LookupIngestTerminal.assert({
    registrationId: acceptance.registration_id,
    sourceLinkId: acceptance.source_link_id,
    ownerConnectionId: acceptance.owner_connection_id,
    localConnectionId: acceptance.local_connection_id,
    connectionGeneration: acceptance.connection_generation,
    linkEpoch: acceptance.link_epoch,
    batchId: unresolved.batchId,
    windowId: received.window_id,
    windowIdentityDigest: received.window_identity_digest,
    bodySha256: received.body_sha256,
  });
  expect(
    await reopened.lookupIngestTerminal(
      app.scope.actorId,
      app.secondSessionId,
      lookup,
    ),
  ).toMatchObject({ kind: "committed", observationCount: 1 });
  const tenantRegistry = await app.control
    .selectFrom("tenants")
    .select("database_name")
    .where("tenant_id", "=", app.scope.actorId)
    .executeTakeFirstOrThrow();
  await expect(
    app.owner.transaction().execute((trx: wr<Transaction<TenantSchema>>) =>
      readPlannedLocalBatchEvidence(trx, {
        tenantId: app.scope.actorId,
        databaseName: tenantRegistry.database_name,
        batchId: unresolved.batchId,
        bodySha256: unresolved.bodySha256,
      }),
    ),
  ).rejects.toThrow("Plan060 unresolved batch already has terminal evidence");
}, 180_000);

for (const phase of [
  "slot_quarantined",
  "candidate_created",
  "candidate_verified",
  "published",
] as const) {
  test(
    `records owner-surviving coordinator process loss after ${phase}`,
    async () => runPlannedUpgradeCoordinatorLoss(phase),
    360_000,
  );
}

test("publishes a planned local successor only after the captured owner exits", async () => {
  const {
    app,
    workerResourcesRoot,
    journalPath,
    modeMarkerPath,
    modelCallsPath,
    journalBefore,
    lifecycleParent,
    slot,
    oldResource,
    handoff,
    coordinator,
  } = await preparePlannedLocalUpgrade();
  const { upgradeId } = await coordinator.begin(handoff);
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "resource_generation"])
      .where("id", "=", oldResource.slotId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ state: "quarantined", resource_generation: 5 });
  await coordinator.createAndRecordCandidate(upgradeId);
  await coordinator.verifyCandidate(upgradeId);
  const candidateRootPresent = existsSync(workerResourcesRoot);
  expect(candidateRootPresent).toBe(true);
  const staleSlotTupleWrites: Array<{
    name: string;
    original: string;
    changed: string;
    write(value: string): Promise<unknown>;
  }> = [
    {
      name: "worker origin",
      original: slot.worker_origin,
      changed: `${slot.worker_origin}/stale`,
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ worker_origin: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "WSS path",
      original: slot.wss_path,
      changed: "/stale-upload",
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ wss_path: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "lifecycle authority",
      original: slot.lifecycle_authority_id,
      changed: `${slot.lifecycle_authority_id}-stale`,
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ lifecycle_authority_id: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "credential digest",
      original: slot.credential_digest,
      changed: "f".repeat(64),
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ credential_digest: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "clean receipt",
      original: slot.clean_receipt_id,
      changed: `${slot.clean_receipt_id}-stale`,
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ clean_receipt_id: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "verification time",
      original: slot.verified_at,
      changed: "2026-10-08T00:00:00.000Z",
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ verified_at: value })
          .where("id", "=", slot.id)
          .execute(),
    },
  ];
  for (const variant of staleSlotTupleWrites) {
    await variant.write(variant.changed);
    await expect(coordinator.publish(upgradeId)).rejects.toThrow();
    expect(
      await app.control
        .selectFrom("ingest_worker_slots")
        .select(["state", "resource_generation"])
        .where("id", "=", slot.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "quarantined", resource_generation: 5 });
    expect(
      await app.control
        .selectFrom("planned_local_slot_upgrades")
        .select(["phase", "published_at"])
        .where("upgrade_id", "=", upgradeId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ phase: "candidate_verified", published_at: null });
    await variant.write(variant.original);
  }
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select([
        "worker_origin",
        "wss_path",
        "lifecycle_authority_id",
        "credential_digest",
        "clean_receipt_id",
        "verified_at",
      ])
      .where("id", "=", slot.id)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({
    worker_origin: slot.worker_origin,
    wss_path: slot.wss_path,
    lifecycle_authority_id: slot.lifecycle_authority_id,
    credential_digest: slot.credential_digest,
    clean_receipt_id: slot.clean_receipt_id,
    verified_at: slot.verified_at,
  });
  await coordinator.publish(upgradeId);
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(2);
  expect(
    await app.control
      .selectFrom("planned_local_slot_upgrades")
      .select(["phase", "published_at"])
      .where("upgrade_id", "=", upgradeId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ phase: "published" });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "resource_generation"])
      .where("id", "=", oldResource.slotId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ state: "available", resource_generation: 6 });
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select(["id"])
      .where("tenant_id", "=", app.scope.actorId)
      .where("state", "in", ["reserving", "active", "quarantined"])
      .execute(),
  ).toEqual([]);
}, 360_000);

test("streams group material at its exact UTF-8 limit and cancels one byte over before suggestion dispatch", async () => {
  const exact = await fixture({
    observedWorkResponseBytes: {
      group_material: MAX_OBSERVED_GROUP_MATERIAL_BYTES,
      reserve_suggestion: MAX_OBSERVED_READ_BYTES,
    },
    providerOutputText(format: string, userInput: string): string | undefined {
      if (format !== "memory_extraction_v2") return undefined;
      const decoded: unknown = JSON.parse(userInput);
      if (
        typeof decoded !== "object" ||
        decoded === null ||
        !("sources" in decoded) ||
        !("memories" in decoded) ||
        !("calendarEntries" in decoded)
      )
        throw new Error("Memory extraction fixture input is invalid");
      const material = MemoryExtractionMaterial.assert({
        completeForJob: true,
        sources: decoded.sources,
        memories: decoded.memories,
        calendarEntries: decoded.calendarEntries,
      });
      const source = material.sources.find(
        (item: r<(typeof material.sources)[number]>) => item.primary,
      );
      if (source === undefined)
        throw new Error("Primary fixture source is missing");
      return JSON.stringify({
        candidate: {
          content: "會議".repeat(500),
          sourceRefIds: [source.sourceRefId],
          supersedesIds: material.memories.map(
            (memory: r<(typeof material.memories)[number]>) => memory.id,
          ),
          calendar: [],
        },
      });
    },
  });
  const exactReport = await runUploadBuilder(exact, "ordinary-original");
  expect(exactReport.errors).toEqual([null]);
  expect(exactReport.results[0]).toMatchObject({ kind: "committed" });
  expect(exact.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
  ]);
  expect(exact.observedWorkResponseCancellationKinds).toEqual([]);

  const oversized = await fixture({
    observedWorkResponseBytes: {
      group_material: MAX_OBSERVED_GROUP_MATERIAL_BYTES + 1,
    },
  });
  const oversizedReport = await runUploadBuilder(
    oversized,
    "ordinary-original",
  );
  expect(oversizedReport.errors).toEqual([null]);
  expect(oversizedReport.results[0]).toMatchObject({ kind: "received" });
  expect(oversized.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
  ]);
  expect(oversized.observedWorkResponseCancellationKinds).toEqual([
    "group_material",
  ]);

  const unchangedLimit = await fixture({
    observedWorkResponseBytes: {
      reserve_suggestion: MAX_OBSERVED_READ_BYTES + 1,
    },
  });
  const unchangedLimitReport = await runUploadBuilder(
    unchangedLimit,
    "ordinary-original",
  );
  expect(unchangedLimitReport.errors).toEqual([null]);
  expect(unchangedLimitReport.results[0]).toMatchObject({ kind: "received" });
  expect(unchangedLimit.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
  ]);
  expect(unchangedLimit.observedWorkResponseCancellationKinds).toEqual([
    "reserve_suggestion",
  ]);
}, 120_000);

test("observed source event reaches the authenticated worker from the Go Store", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "lost-terminal-ack");
  expect(report.errors).toEqual(["Native terminal persistence interrupted"]);
  expect(report.results).toEqual([null]);
  const read = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  expect(read?.args[5]).toMatchObject({
    sessionId: app.scope.sessionId,
    reservationId: expect.any(String),
    grantId: expect.any(String),
    socketId: expect.any(String),
    leaseId: expect.any(String),
    workerFence: 1,
  });
  expect(report.events).toContain("server:ready_for_body");
  expect(report.events).toContain("server:received");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal-ack-lost:"),
    ),
  ).toBe(true);
  const scratch = new Database(
    join(app.directory, "scratch", "scratch.sqlite"),
    {
      readonly: true,
      strict: true,
    },
  );
  try {
    const batch = report.events.find((event: r<string>) =>
      event.startsWith("native:batch:"),
    );
    expect(batch).toBeDefined();
    const batchId = batch?.slice("native:batch:".length) ?? "";
    const staged = scratch
      .query<{ raw_body: Uint8Array; state: string }, [string, string]>(
        "SELECT payload.raw_body, manifest.state FROM staged_batch_payloads AS payload JOIN staged_batch_manifests AS manifest ON manifest.tenant_id=payload.tenant_id AND manifest.batch_id=payload.batch_id WHERE manifest.tenant_id=? AND manifest.batch_id=?",
      )
      .get(app.scope.actorId, batchId);
    if (staged === null)
      throw new Error("Observed source fixture has no staged payload");
    expect(staged.state).toBe("awaiting_normalization");
    expect(
      report.events.filter((event: r<string>) =>
        event.startsWith("client:binary:"),
      ),
    ).toEqual([
      `client:binary:${createHash("sha256").update(staged.raw_body).digest("hex")}:${staged.raw_body.byteLength}`,
    ]);
    const body = JSON.parse(Buffer.from(staged.raw_body).toString("utf8"));
    expect(body.observations).toHaveLength(1);
    expect(
      body.observations.map(
        (observation: r<{ text: string }>) => observation.text,
      ),
    ).toEqual(["ordinary source message"]);
  } finally {
    scratch.close();
  }
  const recovery = await runUploadBuilder(app, "recover-terminals", {
    databasePath: report.databasePath,
  });
  expect(recovery.recovered).toEqual({ recorded: 1, pending: 0 });
  expect(recovery.remaining).toEqual([]);
  expect(recovery.events).toContain("native:pending-terminals:1");
  expect(recovery.events).toContain("native:pending-terminals:0");
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(recovery.recoveryAgain).toEqual({ recorded: 0, pending: 0 });
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toHaveLength(1);
  expect(app.sourceOriginalPayloads).toHaveLength(1);
  expect(app.sourceOriginalPayloads[0]).not.toContain(
    "ordinary source message",
  );
  if (app.providerCalls.length === 0)
    throw new Error(
      JSON.stringify({
        events: report.events,
        controlRPCPaths: app.controlRPCPaths,
        sourceOriginal: app.sourceOriginalPayloads,
      }),
    );
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
  ]);
  expect(
    await app.owner
      .selectFrom("processing_receipts")
      .select("outcome")
      .execute(),
  ).toMatchObject([{ outcome: "no_candidate" }]);
  expect(
    await app.owner.selectFrom("replyable_messages").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("text")
      .where("group_id", "=", app.scope.groupId)
      .execute(),
  ).toEqual([{ text: "Synthetic suggested reply" }]);
  const published = await app.control
    .selectFrom("group_suggestions")
    .select("id")
    .where("group_id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  const commonRequest = ReadCommonSuggestion.assert({
    groupId: app.scope.groupId,
    ownerConnectionId: app.scope.ownerConnectionId,
    source: {
      chat: app.scope.chat,
      messageId: "ordinary-source-message",
      partId: "",
    },
  });
  const commonResponse = await app.request(
    `${app.controlOrigin}/v1/groups/suggestions/read`,
    {
      method: "POST",
      headers: {
        cookie: app.secondCookie,
        "content-type": "application/json",
      },
      body: JSON.stringify(commonRequest),
    },
  );
  expect(commonResponse.status).toBe(200);
  const commonResult = ReadCommonSuggestionResult.assert(
    await commonResponse.json(),
  );
  expect(commonResult).toEqual({
    kind: "ready",
    request: commonRequest,
    suggestionId: published.id,
    text: "Synthetic suggested reply",
  });
  expect(
    await app.control
      .selectFrom("first_funding_claims")
      .select("claim_id")
      .execute(),
  ).toHaveLength(1);
  const originalFunding = await app.control
    .selectFrom("first_funding_claims")
    .select(["claim_id", "group_id", "work_key"])
    .executeTakeFirstOrThrow();
  await app.control
    .insertInto("pilot_creation_grants")
    .values({
      id: `pilot-${crypto.randomUUID()}`,
      tenant_id: app.scope.actorId,
      issued_at: new Date().toISOString(),
      consumed_group_id: null,
    })
    .execute();
  const groupResponse = await app.request(`${app.controlOrigin}/v1/groups`, {
    method: "POST",
    headers: {
      cookie: app.scope.cookie,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      operationId: `group-${crypto.randomUUID()}`,
      name: "Second observed-work group",
    }),
  });
  expect(groupResponse.status).toBe(201);
  const secondGroup = CreatePaidGroupResult.assert(await groupResponse.json());
  if (secondGroup.kind !== "created")
    throw new Error("Second paid group fixture failed");
  const secondSelection = await app.request(
    `${app.controlOrigin}/v1/groups/${secondGroup.groupId}/selection`,
    {
      method: "PATCH",
      headers: {
        cookie: app.scope.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        operationId: `selection-${crypto.randomUUID()}`,
        expectedRevision: 0,
        add: [app.scope.chat],
      }),
    },
  );
  expect(secondSelection.status).toBe(200);
  const secondRevision = await app.control
    .selectFrom("paid_groups")
    .innerJoin(
      "chat_selection_rules",
      "chat_selection_rules.group_id",
      "paid_groups.id",
    )
    .select([
      "paid_groups.access_revision as accessRevision",
      "chat_selection_rules.revision as ruleRevision",
    ])
    .where("paid_groups.id", "=", secondGroup.groupId)
    .executeTakeFirstOrThrow();
  const secondLinkResponse = await app.request(
    `${app.controlOrigin}/v1/ingest/source-links`,
    {
      method: "POST",
      headers: {
        cookie: app.scope.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        registrationId: app.scope.registrationId,
        localConnectionId: app.scope.connectionGeneration,
        linkEpoch: app.scope.linkEpoch,
        groupId: secondGroup.groupId,
        chat: app.scope.chat,
        expectedAccessRevision: secondRevision.accessRevision,
        expectedRuleRevision: secondRevision.ruleRevision,
      }),
    },
  );
  expect(secondLinkResponse.status).toBe(200);
  const secondLink = RegisterIngestSourceLinkResult.assert(
    await secondLinkResponse.json(),
  );
  if (secondLink.kind !== "registered")
    throw new Error("Second source link fixture failed");
  const secondScope: TestScope = {
    ...app.scope,
    accessRevision: secondLink.accessRevision,
    assignmentEpoch: secondLink.assignmentEpoch,
    assignmentId: secondLink.assignmentId,
    groupId: secondGroup.groupId,
    ownerConnectionId: secondLink.ownerConnectionId,
    ruleRevision: secondLink.ruleRevision,
    sourceLinkId: secondLink.sourceLinkId,
    reservationInput: ReserveIngest.assert({
      operationId: `reserve-${crypto.randomUUID()}`,
      registrationId: app.scope.registrationId,
      sourceLinkId: secondLink.sourceLinkId,
      groupId: secondGroup.groupId,
      chat: app.scope.chat,
      connectionGeneration: app.scope.connectionGeneration,
      expectedAccessRevision: secondLink.accessRevision,
      expectedRuleRevision: secondLink.ruleRevision,
      assignmentId: secondLink.assignmentId,
      assignmentEpoch: secondLink.assignmentEpoch,
    }),
  };
  const activeScratch = new Database(
    join(app.directory, "scratch", "scratch.sqlite"),
    { readonly: true, strict: true },
  );
  let leaseExpiry = 0;
  try {
    leaseExpiry =
      activeScratch
        .query<
          { expires_at_ms: number },
          [string, string, string, string, string]
        >(
          "SELECT expires_at_ms FROM chat_upload_leases WHERE tenant_id=? AND network=? AND account_id=? AND realm_id=? AND conversation_id=?",
        )
        .get(
          app.scope.actorId,
          app.scope.chat.network,
          app.scope.chat.accountId,
          "",
          app.scope.chat.conversationId,
        )?.expires_at_ms ?? 0;
  } finally {
    activeScratch.close();
  }
  await delay(Math.max(0, leaseExpiry - Date.now() + 25));
  const providerCallsBeforeReuse = [...app.providerCalls];
  const secondReport = await runUploadBuilder(app, "success", {
    scope: secondScope,
    databasePath: report.databasePath,
  });
  if (secondReport.errors[0] !== null)
    throw new Error(
      JSON.stringify({
        error: secondReport.errors[0],
        result: secondReport.results[0],
        events: secondReport.events,
        nativeCalls: secondReport.nativeCalls,
        controlRPCPaths: app.controlRPCPaths,
      }),
    );
  const secondUploadResult = secondReport.results[0];
  if (
    typeof secondUploadResult !== "object" ||
    secondUploadResult === null ||
    !("kind" in secondUploadResult) ||
    secondUploadResult.kind !== "committed"
  )
    throw new Error(
      JSON.stringify({
        result: secondUploadResult,
        events: secondReport.events,
        nativeCalls: secondReport.nativeCalls,
        controlRPCPaths: app.controlRPCPaths,
      }),
    );
  expect(secondUploadResult).toMatchObject({
    kind: "committed",
    subsetThrough: "1",
  });
  expect(secondReport.events).toContain("server:ready_for_body");
  expect(secondReport.events).toContain("server:received");
  expect(app.providerCalls).toEqual([
    ...providerCallsBeforeReuse,
    "reply_suggestion_v1",
  ]);
  expect(
    await app.owner
      .selectFrom("extraction_attempts")
      .select("attempt_id")
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.owner
      .selectFrom("classification_attempts")
      .select("attempt_id")
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("first_funding_claims")
      .select(["claim_id", "group_id", "work_key"])
      .execute(),
  ).toEqual([originalFunding]);
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select(["group_id", "funding_claim_id"])
      .orderBy("group_id")
      .execute(),
  ).toEqual(
    [
      {
        group_id: app.scope.groupId,
        funding_claim_id: originalFunding.claim_id,
      },
      {
        group_id: secondGroup.groupId,
        funding_claim_id: originalFunding.claim_id,
      },
    ].sort(
      (
        left: r<{ group_id: string; funding_claim_id: string }>,
        right: r<{ group_id: string; funding_claim_id: string }>,
      ) => left.group_id.localeCompare(right.group_id),
    ),
  );
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("text")
      .where("group_id", "=", secondGroup.groupId)
      .execute(),
  ).toEqual([{ text: "Synthetic suggested reply" }]);
}, 120_000);

test("recovers a two-member historical terminal after assignment changes and preserves the next Store batch", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "two-originals-lost-terminal-ack");
  expect(report.errors).toEqual(["Native terminal persistence interrupted"]);
  expect(report.results).toEqual([null]);
  expect(
    report.events.some((event) =>
      event.startsWith("native:terminal-ack-lost:"),
    ),
  ).toBe(true);
  const batchEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:batch:"),
  );
  const batchId = batchEvent?.slice("native:batch:".length);
  if (batchId === undefined)
    throw new Error("Historical Store batch is missing");
  const candidate = await app.owner
    .selectFrom("batch_terminals")
    .select(["candidate_id", "candidate_digest", "member_count"])
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  expect(candidate.member_count).toBe(2);
  expect(candidate.candidate_id).toBe(
    createHash("sha256")
      .update("telephone.batch-terminal-candidate.v2\0")
      .update(JSON.stringify([candidate.candidate_digest]))
      .digest("hex"),
  );
  const read = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  const encodedScope = read?.args[2];
  if (typeof encodedScope !== "object" || encodedScope === null)
    throw new Error("Observed Go Store read context is missing");
  const localScope = LocalPaidPreparationScope.assert(encodedScope);
  const encodedTransport = read?.args[5];
  if (typeof encodedTransport !== "object" || encodedTransport === null)
    throw new Error("Observed Go Store transport is missing");
  const transport = LocalPaidUploadTransport.assert(encodedTransport);
  const appended = runGoStoreFixture(report, {
    mode: "append_legacy_prepare",
    path: report.databasePath,
    scope: localScope,
    messageTexts: ["next actual Store observation"],
  });
  if (
    typeof appended !== "object" ||
    appended === null ||
    !("preparation" in appended)
  )
    throw new Error("Go Store did not prepare the appended observation");
  const preparation = appended.preparation;
  if (
    typeof preparation !== "object" ||
    preparation === null ||
    !("window" in preparation)
  )
    throw new Error("Go Store appended window is missing");
  const window = preparation.window;
  if (
    typeof window !== "object" ||
    window === null ||
    !("count" in window) ||
    typeof window.count !== "number" ||
    !("windowId" in window) ||
    typeof window.windowId !== "string" ||
    !("afterSequence" in window) ||
    typeof window.afterSequence !== "string"
  )
    throw new Error("Go Store appended window has an invalid shape");
  expect(window.count).toBe(1);
  const nextReadRequest = {
    mode: "read",
    path: report.databasePath,
    scope: localScope,
    generation: String(localScope.connectionId),
    windowId: Number(window.windowId),
    subsetAfter: Number(window.afterSequence),
    memberCount: 1,
    transport,
  };
  const nextRead = runGoStoreFixture(report, nextReadRequest);
  if (
    typeof nextRead !== "object" ||
    nextRead === null ||
    !("upload" in nextRead)
  )
    throw new Error("Go Store did not read the appended window");
  const nextUpload = nextRead.upload;
  if (
    typeof nextUpload !== "object" ||
    nextUpload === null ||
    !("batchId" in nextUpload) ||
    typeof nextUpload.batchId !== "string" ||
    !("bodySha256" in nextUpload) ||
    typeof nextUpload.bodySha256 !== "string" ||
    !("bodyJson" in nextUpload) ||
    typeof nextUpload.bodyJson !== "string"
  )
    throw new Error("Go Store appended upload has an invalid shape");
  expect(
    JSON.parse(nextUpload.bodyJson).observations.map(
      (item: r<{ text: string }>) => item.text,
    ),
  ).toEqual(["next actual Store observation"]);
  const before = await app.control
    .selectFrom("paid_groups")
    .innerJoin(
      "chat_selection_rules",
      "chat_selection_rules.group_id",
      "paid_groups.id",
    )
    .select([
      "paid_groups.access_revision as accessRevision",
      "chat_selection_rules.revision as ruleRevision",
    ])
    .where("paid_groups.id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  const removal = await app.handle(
    new Request(
      `${app.controlOrigin}/v1/groups/${app.scope.groupId}/selection`,
      {
        method: "PATCH",
        headers: {
          cookie: app.scope.cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          operationId: `selection-${crypto.randomUUID()}`,
          expectedRevision: before.ruleRevision,
          remove: [app.scope.chat],
        }),
      },
    ),
  );
  expect(removal.status).toBe(200);
  const after = await app.control
    .selectFrom("paid_groups")
    .innerJoin(
      "chat_selection_rules",
      "chat_selection_rules.group_id",
      "paid_groups.id",
    )
    .select([
      "paid_groups.access_revision as accessRevision",
      "chat_selection_rules.revision as ruleRevision",
    ])
    .where("paid_groups.id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  expect(after.accessRevision).toBeGreaterThan(before.accessRevision);
  expect(after.ruleRevision).toBeGreaterThan(before.ruleRevision);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("id")
      .where("group_id", "=", app.scope.groupId)
      .execute(),
  ).toEqual([]);
  await Bun.sleep(120_500);
  const recovery = await runUploadBuilder(app, "recover-terminals", {
    databasePath: report.databasePath,
  });
  if (recovery.recovered === undefined || recovery.recoveryAgain === undefined)
    throw new Error("The recovery fixture omitted its terminal results");
  expect(recovery.recovered.recorded).toBe(1);
  expect(recovery.recovered.pending).toBe(1);
  expect(recovery.recoveryAgain.recorded).toBe(0);
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toHaveLength(1);
  expect(recovery.events).toContain(`native:terminal:${batchId}:recorded`);
  const remainingBatchIds =
    recovery.remaining?.flatMap((item) =>
      typeof item === "object" &&
      item !== null &&
      "batchId" in item &&
      typeof item.batchId === "string"
        ? [item.batchId]
        : [],
    ) ?? [];
  expect(nextUpload.batchId).not.toBe(batchId);
  expect(remainingBatchIds).toEqual([nextUpload.batchId]);
  const nextReadAfterAck = runGoStoreFixture(report, nextReadRequest);
  if (
    typeof nextReadAfterAck !== "object" ||
    nextReadAfterAck === null ||
    !("upload" in nextReadAfterAck)
  )
    throw new Error(
      "Go Store did not retain the next batch after the historical ACK",
    );
  const retainedUpload = nextReadAfterAck.upload;
  if (
    typeof retainedUpload !== "object" ||
    retainedUpload === null ||
    !("batchId" in retainedUpload) ||
    typeof retainedUpload.batchId !== "string" ||
    !("bodySha256" in retainedUpload) ||
    typeof retainedUpload.bodySha256 !== "string"
  )
    throw new Error("Go Store retained upload has an invalid shape");
  expect(retainedUpload.batchId).toBe(nextUpload.batchId);
  expect(retainedUpload.bodySha256).toBe(nextUpload.bodySha256);
}, 180_000);
