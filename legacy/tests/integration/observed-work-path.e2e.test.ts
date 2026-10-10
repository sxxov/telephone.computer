import { expect, test } from "bun:test";
import { createHash, existsSync, readFileSync, join, delay, ingestResourceKey, ReserveIngest, MemoryExtractionMaterial, LookupIngestTerminal, IngestRecycleManager, resource, rpcSecret, gate, within, fixture, reserveOverControl, runUploadBuilder } from "./observed-work-path.support.js";
import type { BuilderReport } from "./observed-work-path.support.js";


test("uploads and acknowledges every same-day Go Store observation", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "two-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(report.events).toContain("server:ready_for_body");
  expect(report.events).toContain("server:received");

  const batchEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:batch:"),
  );
  expect(batchEvent).toBeDefined();
  const batchId = batchEvent?.slice("native:batch:".length) ?? "";
  const uploadEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:upload-result:"),
  );
  expect(uploadEvent).toBeDefined();
  const upload = JSON.parse(
    uploadEvent?.slice("native:upload-result:".length) ?? "{}",
  );
  expect(upload.observationCount).toBe(2);
  const body = JSON.parse(upload.bodyJson);
  expect(body.observations).toHaveLength(2);
  expect(
    body.observations.map(
      (item: r<{ source: { messageId: string }; text: string }>) => [
        item.source.messageId,
        item.text,
      ],
    ),
  ).toEqual([
    ["ordinary-source-message", "ordinary source message"],
    ["ordinary-source-message-2", "ordinary source message 2"],
  ]);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("native:context:ids:ok:"),
    ),
  ).toHaveLength(2);
  expect(report.events).toContain("native:terminal:" + batchId + ":recorded");
  const snapshot = await app.owner
    .selectFrom("observed_snapshots")
    .select(["snapshot_id", "member_count"])
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  expect(snapshot.member_count).toBe(2);
  const proofs = await app.owner
    .selectFrom("observed_snapshot_context_proofs")
    .select(["member_index", "snapshot_id", "work_key", "proof_digest"])
    .where("batch_id", "=", batchId)
    .orderBy("member_index")
    .execute();
  expect(proofs).toHaveLength(2);
  expect(
    proofs.map((proof: r<(typeof proofs)[number]>) => proof.member_index),
  ).toEqual([0, 1]);
  expect(
    proofs.map((proof: r<(typeof proofs)[number]>) => proof.snapshot_id),
  ).toEqual([snapshot.snapshot_id, snapshot.snapshot_id]);
  expect(
    new Set(proofs.map((proof: r<(typeof proofs)[number]>) => proof.work_key))
      .size,
  ).toBe(2);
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
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
    "reply_suggestion_v1",
  ]);
  const workAttempts = await app.control
    .selectFrom("group_work_attempts")
    .select(["prompt_revision", "input_digest"])
    .where("group_id", "=", app.scope.groupId)
    .orderBy("reserved_at")
    .execute();
  expect(workAttempts).toHaveLength(2);
  expect(
    workAttempts.map(
      (attempt: r<(typeof workAttempts)[number]>) => attempt.prompt_revision,
    ),
  ).toEqual(["reply-suggestion-v3", "reply-suggestion-v3"]);
  expect(
    workAttempts.some(
      (attempt: r<(typeof workAttempts)[number]>) =>
        attempt.prompt_revision === "reply-suggestion-v2",
    ),
  ).toBe(false);
  expect(
    workAttempts
      .map((attempt: r<(typeof workAttempts)[number]>) => attempt.input_digest)
      .sort(),
  ).toEqual([...app.providerSuggestionRequestDigests].sort());
  const publications = await app.control
    .selectFrom("suggestion_publications")
    .select("prompt_revision")
    .orderBy("suggestion_id")
    .execute();
  expect(publications).toHaveLength(2);
  expect(
    publications.map(
      (publication: r<(typeof publications)[number]>) =>
        publication.prompt_revision,
    ),
  ).toEqual(["reply-suggestion-v3", "reply-suggestion-v3"]);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ).length,
  ).toBeLessThanOrEqual(2);
}, 120_000);

test("accepted terminal survives actual child replacement, service reopen, and successor reserve", async () => {
  const app = await fixture({ actualChildLifecycle: true });
  const modelCallsPath = join(app.directory, "synthetic-model-call-count.txt");
  const lifecycleOwner = app.localLifecycle;
  if (lifecycleOwner === null) throw new Error("Actual child owner is missing");
  const oldDirectories = lifecycleOwner.ownedDirectories();
  const oldReservationId = await reserveOverControl(app);
  const oldReservation = await app.control
    .selectFrom("ingest_reservations")
    .selectAll()
    .where("id", "=", oldReservationId)
    .executeTakeFirstOrThrow();
  expect(oldReservation.state).toBe("active");
  expect(oldReservation.worker_fence).not.toBeNull();

  const report = await runUploadBuilder(app, "two-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  const batchEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:batch:"),
  );
  const batchId = batchEvent?.slice("native:batch:".length);
  if (batchId === undefined)
    throw new Error("Accepted upload batch is missing");
  const acceptance = await app.control
    .selectFrom("batch_terminal_acceptances")
    .selectAll()
    .where("owner_tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  const received = await app.owner
    .selectFrom("received_batches")
    .select(["window_id", "window_identity_digest", "body_sha256"])
    .where("tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  const lookup = LookupIngestTerminal.assert({
    registrationId: acceptance.registration_id,
    sourceLinkId: acceptance.source_link_id,
    ownerConnectionId: acceptance.owner_connection_id,
    localConnectionId: acceptance.local_connection_id,
    connectionGeneration: acceptance.connection_generation,
    linkEpoch: acceptance.link_epoch,
    batchId,
    windowId: received.window_id,
    windowIdentityDigest: received.window_identity_digest,
    bodySha256: received.body_sha256,
  });
  expect(
    await app.service.lookupIngestTerminal(
      app.scope.actorId,
      app.scope.sessionId,
      lookup,
    ),
  ).toMatchObject({ kind: "committed", observationCount: 2 });
  const acceptedModelCalls = Number(readFileSync(modelCallsPath, "utf8"));
  expect(acceptedModelCalls).toBeGreaterThan(0);

  const manager = new IngestRecycleManager(
    app.control,
    app.service,
    lifecycleOwner.lifecycle,
    rpcSecret,
  );
  const request = await app.service.requestReplacement(
    {
      reservationId: oldReservationId,
      tenantId: app.scope.actorId,
      resource,
      workerFence: oldReservation.worker_fence,
    },
    "completed",
  );
  expect(request.kind).toBe("requested");
  if (request.kind !== "requested")
    throw new Error("Replacement intent missing");
  expect(await manager.runReplacement(request.replacementId)).toEqual({
    kind: "complete",
  });
  expect(oldDirectories).toHaveLength(1);
  expect(existsSync(oldDirectories[0]!)).toBe(false);
  const retired = await app.control
    .selectFrom("ingest_reservations")
    .selectAll()
    .where("id", "=", oldReservationId)
    .executeTakeFirstOrThrow();
  expect(retired).toMatchObject({
    state: "retired",
    resource_payload: ingestResourceKey(resource),
  });

  await manager.close();
  const reopened = await app.reopenService();
  expect(
    await reopened.lookupIngestTerminal(
      app.scope.actorId,
      app.scope.sessionId,
      lookup,
    ),
  ).toMatchObject({ kind: "committed", observationCount: 2 });
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(acceptedModelCalls);
  const successor = await reopened.reserve(
    app.scope.actorId,
    app.scope.sessionId,
    ReserveIngest.assert({
      ...app.scope.reservationInput,
      operationId: `reserve-successor-${crypto.randomUUID()}`,
    }),
  );
  if (successor.kind !== "reserved") {
    const slotState = await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "worker_id", "resource_generation"])
      .where("id", "=", resource.slotId)
      .executeTakeFirst();
    const reservationStates = await app.control
      .selectFrom("ingest_reservations")
      .select(["id", "state", "worker_fence"])
      .where("tenant_id", "=", app.scope.actorId)
      .execute();
    const phases = await app.control
      .selectFrom("ingest_replacements")
      .select([
        "reservation_id",
        "phase",
        "reason",
        "claim_id",
        "claim_expires_at",
      ])
      .where("tenant_id", "=", app.scope.actorId)
      .execute();
    throw new Error(
      `Successor reservation ${successor.kind}; slot=${JSON.stringify(slotState)}; reservations=${JSON.stringify(reservationStates)}; replacements=${JSON.stringify(phases)}`,
    );
  }
  expect(successor.reservationId).not.toBe(oldReservationId);
  expect(successor.resource).toMatchObject({
    slotId: resource.slotId,
    resourceGeneration: 2,
  });
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(acceptedModelCalls);
  const rows = await app.control
    .selectFrom("ingest_reservations")
    .select(["id", "state", "resource_payload"])
    .where("tenant_id", "=", app.scope.actorId)
    .orderBy("created_at")
    .execute();
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ id: oldReservationId, state: "retired" });
  expect(rows[1]).toMatchObject({
    id: successor.reservationId,
    state: "active",
  });
  const publishedDirectories = lifecycleOwner
    .ownedDirectories()
    .filter((path: r<string>) => existsSync(path));
  expect(publishedDirectories).toHaveLength(1);
  await manager.close();
  expect(existsSync(publishedDirectories[0]!)).toBe(true);
  await reopened.close();
  await lifecycleOwner.close();
  expect(existsSync(publishedDirectories[0]!)).toBe(false);
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(acceptedModelCalls);
}, 120_000);

test("queues the final terminal hint while the native upload receipt is being saved", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(
    app,
    "two-originals-early-terminal-ready",
  );
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  const recordStarted = report.events.indexOf("native:record:start");
  const terminalReady = report.events.indexOf("server:terminal_ready");
  const recordFinished = report.events.indexOf("native:record:finish");
  expect(recordStarted).toBeGreaterThanOrEqual(0);
  expect(terminalReady).toBeGreaterThan(recordStarted);
  expect(recordFinished).toBeGreaterThan(terminalReady);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toHaveLength(1);
}, 120_000);

test("returns received after a lost terminal hint and records its saved terminal during recovery", async () => {
  const suggestion = gate();
  const firstPendingLookup = gate();
  let lookupCount = 0;
  const app = await fixture({
    beforeProviderRequest: async (format) => {
      if (format === "reply_suggestion_v1")
        await within(suggestion.wait(), "synthetic suggestion release", 30_000);
    },
    beforeTerminalLookup: async () => {
      if (++lookupCount === 1)
        await within(
          firstPendingLookup.wait(),
          "pending lookup release",
          30_000,
        );
    },
  });
  const uploading = runUploadBuilder(app, "two-originals-lost-terminal-ready");
  let report: BuilderReport | null = null;
  try {
    await Promise.all([
      within(suggestion.entered, "synthetic suggestions entered", 10_000),
      within(
        firstPendingLookup.entered,
        "pending terminal lookup entered",
        10_000,
      ),
    ]);
    suggestion.release();

    const terminalDeadline = Date.now() + 10_000;
    let terminalSaved = false;
    while (Date.now() < terminalDeadline) {
      terminalSaved =
        (
          await app.owner
            .selectFrom("batch_terminals")
            .select("batch_id")
            .execute()
        ).length > 0;
      if (terminalSaved) break;
      await delay(10);
    }
    if (!terminalSaved)
      throw new Error("The terminal was not saved after releasing suggestions");
    firstPendingLookup.release();
    report = await within(uploading, "lost-hint upload builder", 50_000);
  } finally {
    suggestion.release();
    firstPendingLookup.release();
    await within(
      uploading.then(
        () => undefined,
        () => undefined,
      ),
      "lost-hint upload builder cleanup",
      50_000,
    );
  }
  if (report === null) throw new Error("The lost-hint upload did not complete");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "2",
  });
  expect(report.events).toContain("server:terminal_ready");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(false);
  const recovery = await runUploadBuilder(app, "recover-terminals", {
    databasePath: report.databasePath,
  });
  expect(recovery.recovered).toEqual({ recorded: 1, pending: 0 });
  expect(recovery.recoveryAgain).toEqual({ recorded: 0, pending: 0 });
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
}, 120_000);

test("rejects foreign and pre-received terminal hints without acknowledging a terminal", async () => {
  for (const scenario of [
    "two-originals-foreign-terminal-ready",
    "two-originals-pre-received-terminal-ready",
  ]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toEqual(["Upload response invalid"]);
    expect(report.results).toEqual([null]);
    expect(
      report.events.some((event: r<string>) =>
        event.startsWith("native:terminal:"),
      ),
    ).toBe(false);
    expect(
      report.nativeCalls.some(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatTerminal",
      ),
    ).toBe(false);
  }
}, 120_000);

test("rejects a duplicate terminal hint before native terminal acknowledgement", async () => {
  const suggestion = gate();
  const firstPendingLookup = gate();
  let lookupCount = 0;
  const app = await fixture({
    beforeProviderRequest: async (format) => {
      if (format === "reply_suggestion_v1")
        await within(suggestion.wait(), "synthetic suggestion release", 30_000);
    },
    beforeTerminalLookup: async () => {
      if (++lookupCount === 1)
        await within(
          firstPendingLookup.wait(),
          "pending lookup release",
          30_000,
        );
    },
  });
  const uploading = runUploadBuilder(
    app,
    "two-originals-duplicate-terminal-ready",
  );
  let report: BuilderReport | null = null;
  try {
    await Promise.all([
      within(suggestion.entered, "synthetic suggestions entered", 10_000),
      within(
        firstPendingLookup.entered,
        "pending terminal lookup entered",
        10_000,
      ),
    ]);
    suggestion.release();

    const terminalDeadline = Date.now() + 10_000;
    let terminalSaved = false;
    while (Date.now() < terminalDeadline) {
      terminalSaved =
        (
          await app.owner
            .selectFrom("batch_terminals")
            .select("batch_id")
            .execute()
        ).length > 0;
      if (terminalSaved) break;
      await delay(10);
    }
    if (!terminalSaved)
      throw new Error("The terminal was not saved after releasing suggestions");
    firstPendingLookup.release();
    report = await within(uploading, "duplicate-hint upload builder", 50_000);
  } finally {
    suggestion.release();
    firstPendingLookup.release();
    await within(
      uploading.then(
        () => undefined,
        () => undefined,
      ),
      "duplicate-hint upload builder cleanup",
      50_000,
    );
  }
  if (report === null)
    throw new Error("The duplicate-hint upload did not complete");
  expect(report.errors).toEqual(["Upload response invalid"]);
  expect(report.results).toEqual([null]);
  expect(report.events).toContain("test:duplicate-terminal_ready");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(false);
  expect(
    report.nativeCalls.some(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "recordPaidChatTerminal",
    ),
  ).toBe(false);
}, 120_000);

test("saves a valid terminal acknowledgement when its upload socket closes during persistence", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(
    app,
    "two-originals-close-during-terminal-ack",
  );
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(report.events).toContain("native:terminal-ack-start");
  expect(report.events).toContain("native:terminal-ack-socket-closed");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(true);
  expect(
    report.nativeCalls.filter(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "recordPaidChatTerminal",
    ),
  ).toHaveLength(1);
}, 120_000);

test("publishes both suggestions from the final superseding memory and calendar heads", async () => {
  const app = await fixture({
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
      const moved = source.normalizedText.includes("moved");
      const content = moved
        ? "The team meeting moved to 2026-10-13 and ends on 2026-10-14."
        : "The team meeting is scheduled for 2026-10-12 and ends on 2026-10-13.";
      const fromDate = moved ? "2026-10-13" : "2026-10-12";
      const toDate = moved ? "2026-10-14" : "2026-10-13";
      return JSON.stringify({
        candidate: {
          content,
          sourceRefIds: [source.sourceRefId],
          supersedesIds: material.memories.map(
            (memory: r<(typeof material.memories)[number]>) => memory.id,
          ),
          calendar: [
            {
              kind: "date",
              previousEntryId: material.calendarEntries[0]?.id ?? null,
              fromDate,
              toDate,
            },
          ],
        },
      });
    },
  });
  const report = await runUploadBuilder(app, "two-originals", {
    messageTexts: [
      "The team meeting is scheduled for 2026-10-12 and ends on 2026-10-13.",
      "The team meeting moved to 2026-10-13 and ends on 2026-10-14.",
    ],
  });
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
    "reply_suggestion_v1",
  ]);

  const memories = await app.owner
    .selectFrom("memory_events")
    .select(["id", "content"])
    .orderBy("recorded_at")
    .execute();
  expect(memories).toHaveLength(2);
  const firstMemory = memories[0];
  const secondMemory = memories[1];
  if (firstMemory === undefined || secondMemory === undefined)
    throw new Error("The supersession fixture did not commit both memories");
  expect(
    memories.map((memory: r<(typeof memories)[number]>) => memory.content),
  ).toEqual([
    "The team meeting is scheduled for 2026-10-12 and ends on 2026-10-13.",
    "The team meeting moved to 2026-10-13 and ends on 2026-10-14.",
  ]);
  expect(
    await app.owner.selectFrom("memory_supersessions").selectAll().execute(),
  ).toEqual([
    {
      old_memory_id: firstMemory.id,
      new_memory_id: secondMemory.id,
    },
  ]);
  expect(
    await app.owner.selectFrom("memory_active").selectAll().execute(),
  ).toEqual([{ memory_id: secondMemory.id }]);
  const calendar = await app.owner
    .selectFrom("calendar_entries")
    .select(["id", "memory_id", "previous_entry_id", "from_date", "to_date"])
    .orderBy("recorded_at")
    .execute();
  expect(calendar).toHaveLength(2);
  const firstCalendar = calendar[0];
  const secondCalendar = calendar[1];
  if (firstCalendar === undefined || secondCalendar === undefined)
    throw new Error(
      "The calendar supersession fixture did not commit both entries",
    );
  expect(firstCalendar.memory_id).toBe(firstMemory.id);
  expect(secondCalendar.previous_entry_id).toBe(firstCalendar.id);
  expect(secondCalendar).toMatchObject({
    memory_id: secondMemory.id,
    from_date: "2026-10-13",
    to_date: "2026-10-14",
  });

  expect(app.providerUserInputs).toHaveLength(2);
  expect(
    app.providerUserInputs.map((input) => JSON.parse(input).memories),
  ).toEqual([
    ["The team meeting moved to 2026-10-13 and ends on 2026-10-14."],
    ["The team meeting moved to 2026-10-13 and ends on 2026-10-14."],
  ]);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("text")
      .where("group_id", "=", app.scope.groupId)
      .execute(),
  ).toEqual([
    { text: "Synthetic suggested reply" },
    { text: "Synthetic suggested reply" },
  ]);
}, 120_000);

test("publishes suggestions with both active memories from one chat and retains every dependency", async () => {
  const texts = [
    "The Oriole review is scheduled for 2026-10-23. Can you confirm?",
    "The Cedar call is scheduled for 2026-11-02. Can you confirm?",
  ];
  const app = await fixture({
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
      const date = source.normalizedText.includes("Oriole")
        ? "2026-10-23"
        : "2026-11-02";
      const endDate = source.normalizedText.includes("Oriole")
        ? "2026-10-24"
        : "2026-11-03";
      return JSON.stringify({
        candidate: {
          content: source.normalizedText,
          sourceRefIds: [source.sourceRefId],
          supersedesIds: [],
          calendar: [
            {
              kind: "date",
              previousEntryId: null,
              fromDate: date,
              toDate: endDate,
            },
          ],
        },
      });
    },
  });
  const report = await runUploadBuilder(app, "two-originals", {
    messageTexts: texts,
  });
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
    "reply_suggestion_v1",
  ]);
  const memories = await app.owner
    .selectFrom("memory_events as memory")
    .innerJoin("memory_active as active", "active.memory_id", "memory.id")
    .select(["memory.id", "memory.content"])
    .execute();
  expect(
    memories
      .map((memory: r<(typeof memories)[number]>) => memory.content)
      .sort(),
  ).toEqual([...texts].sort());
  expect(app.providerUserInputs).toHaveLength(2);
  for (const input of app.providerUserInputs) {
    const packet: unknown = JSON.parse(input);
    if (
      typeof packet !== "object" ||
      packet === null ||
      !("memories" in packet) ||
      !Array.isArray(packet.memories)
    )
      throw new Error("Suggestion fixture input is invalid");
    expect([...packet.memories].sort()).toEqual([...texts].sort());
  }
  const suggestions = await app.control
    .selectFrom("group_suggestions")
    .select("id")
    .where("group_id", "=", app.scope.groupId)
    .execute();
  expect(suggestions).toHaveLength(2);
  for (const suggestion of suggestions) {
    const dependencies = await app.control
      .selectFrom("suggestion_dependencies")
      .select(["owner_tenant_id", "memory_id"])
      .where("suggestion_id", "=", suggestion.id)
      .execute();
    expect(dependencies).toHaveLength(2);
    expect(
      dependencies
        .map((dependency: r<(typeof dependencies)[number]>) => [
          dependency.owner_tenant_id,
          dependency.memory_id,
        ])
        .sort(),
    ).toEqual(
      memories
        .map((memory: r<(typeof memories)[number]>) => [
          app.scope.actorId,
          memory.id,
        ])
        .sort(),
    );
  }
  expect(
    await app.owner.selectFrom("memory_citations").selectAll().execute(),
  ).toHaveLength(2);
  expect(
    await app.owner
      .selectFrom("calendar_entries")
      .select("from_date")
      .orderBy("from_date")
      .execute(),
  ).toEqual([{ from_date: "2026-10-23" }, { from_date: "2026-11-02" }]);
  expect(
    report.nativeCalls.filter(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "recordPaidChatTerminal",
    ),
  ).toHaveLength(1);
}, 120_000);

test("worker shutdown during the second member extraction drains before terminal publication", async () => {
  const secondExtraction = gate();
  let extractionCalls = 0;
  const app = await fixture({
    beforeProviderRequest: async (format: string) => {
      if (format === "memory_extraction_v2" && ++extractionCalls === 2)
        await secondExtraction.wait();
    },
  });
  const upload = runUploadBuilder(app, "two-originals");
  await secondExtraction.entered;
  const closing = app.closeWorker();
  secondExtraction.release();
  await closing;
  const report = await upload;

  expect(extractionCalls).toBe(2);
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(false);
  expect(
    await app.control.selectFrom("group_suggestions").selectAll().execute(),
  ).toEqual([]);
}, 120_000);
