import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type {
  Kysely,
  KyselyPlugin,
  PluginTransformQueryArgs,
  PluginTransformResultArgs,
} from "kysely";
import {
  IngestResource,
  ingestResourceKey,
} from "@telephone/contracts/control";
import type {
  IngestLifecycleOperation,
  IngestReplacementCandidate,
} from "@telephone/contracts/ingest-lifecycle";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import {
  IngestRecycleManager,
  type IngestWorkerLifecycle,
} from "../../packages/control/src/recycle.js";
import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
} from "../../packages/control/src/ingest-worker-credentials.js";
import { TENANT_SCHEMA_VERSION } from "../../packages/control/src/tenants.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import type {
  TursoDatabase,
  TursoProvider,
} from "../../packages/control/src/turso.js";

const secret = "synthetic-recycle-test-credential-secret";
const authorityId = "fixture-lifecycle-authority";
const tenantId = "recycle-tenant";
const databaseName = "recycle-owner";
const organization = "fixture-organization";
const group = "fixture-group";
const hostname = "recycle-fixture.turso.io";
const resource = IngestResource.assert({
  slotId: "recycle-slot",
  workerId: "old-worker",
  machineId: "old-machine",
  volumeId: "old-volume",
  resourceGeneration: 1,
});

const directories: string[] = [];
const controls: Kysely<ControlSchema>[] = [];
const owners: Kysely<TenantSchema>[] = [];
const services: IngestReservationService[] = [];
const managers: IngestRecycleManager[] = [];

afterEach(async () => {
  for (const manager of managers) await manager.close();
  for (const service of services) await service.close();
  for (const db of owners) await db.destroy();
  for (const db of controls) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  managers.length = 0;
  services.length = 0;
  owners.length = 0;
  controls.length = 0;
  directories.length = 0;
});

interface Fixture {
  directory: string;
  control: Kysely<ControlSchema>;
  owner: Kysely<TenantSchema>;
  service: IngestReservationService;
  manager(lifecycle: r<IngestWorkerLifecycle>): IngestRecycleManager;
  independentManager(
    lifecycle: r<IngestWorkerLifecycle>,
  ): Promise<IngestRecycleManager>;
  request(): Promise<string>;
}

async function fixture(
  resourceGeneration = resource.resourceGeneration,
): Promise<Fixture> {
  const fixtureResource = { ...resource, resourceGeneration };
  const directory = await makeTempDir("telephone-ingest-recycle-");
  directories.push(directory);
  const control = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controls.push(control);
  await migrateControl(control);
  const owner = await openTenantDatabase(
    `file:${join(directory, `${databaseName}.db`)}`,
    "synthetic-owner-token",
  );
  owners.push(owner);
  await migrateTenant(owner);
  await claimTenantIdentity(owner, tenantId, databaseName);
  const now = new Date().toISOString();
  await control
    .insertInto("tenants")
    .values({
      tenant_id: tenantId,
      database_name: databaseName,
      schema_version: TENANT_SCHEMA_VERSION,
      ready: 1,
      updated_at: now,
    })
    .execute();
  await control
    .insertInto("tenant_operations")
    .values({
      tenant_id: tenantId,
      operation_id: "provision-op",
      generation: 1,
      state: "ready",
      error_code: null,
      updated_at: now,
      provision_expected_organization_id: organization,
      provision_expected_group_name: group,
      provision_provider_database_id: "provider-db",
      provision_provider_database_name: databaseName,
      provision_provider_hostname: hostname,
      provision_provider_organization_id: organization,
      provision_provider_group_name: group,
    })
    .execute();
  const provider: TursoProvider = {
    async inspect(name: string): Promise<TursoDatabase | null> {
      return { id: "provider-db", name, hostname, group };
    },
    async create(): Promise<never> {
      throw new Error("Unexpected provider create");
    },
    async mint(): Promise<string> {
      return "synthetic-owner-token";
    },
  };
  const makeService = (db: wr<Kysely<ControlSchema>>) =>
    new IngestReservationService(
      db,
      provider,
      { organization, group, managementToken: "synthetic-management-token" },
      secret,
      async () => {
        const db = await openTenantDatabase(
          `file:${join(directory, `${databaseName}.db`)}`,
          "synthetic-owner-token",
        );
        owners.push(db);
        return db;
      },
      async () => {
        throw new Error("Worker activation is outside this fixture");
      },
      "http://localhost:8080",
    );
  const service = makeService(control);
  services.push(service);
  await control
    .insertInto("ingest_worker_slots")
    .values({
      id: resource.slotId,
      worker_id: resource.workerId,
      machine_id: resource.machineId,
      volume_id: resource.volumeId,
      resource_generation: fixtureResource.resourceGeneration,
      worker_origin: "https://old-worker.example.test",
      wss_path: "/ingest",
      lifecycle_authority_id: authorityId,
      clean_receipt_id: "old-clean-receipt",
      verified_at: now,
      credential_digest: ingestWorkerCredentialDigest(
        deriveIngestWorkerCredential(secret, fixtureResource),
      ),
      state: "reserving",
    })
    .execute();
  const reservationId = "recycle-reservation";
  await control
    .insertInto("ingest_reservations")
    .values({
      id: reservationId,
      tenant_id: tenantId,
      slot_id: resource.slotId,
      resource_payload: ingestResourceKey(fixtureResource),
      state: "reserving",
      worker_fence: null,
      created_at: now,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      activation_receipt: null,
    })
    .execute();
  return {
    directory,
    control,
    owner,
    service,
    manager(lifecycle: r<IngestWorkerLifecycle>) {
      const manager = new IngestRecycleManager(
        control,
        service,
        lifecycle,
        secret,
      );
      managers.push(manager);
      return manager;
    },
    async independentManager(lifecycle: r<IngestWorkerLifecycle>) {
      const db = await openControlDatabase(
        `file:${join(directory, "control.db")}`,
      );
      controls.push(db);
      const independentService = makeService(db);
      services.push(independentService);
      const manager = new IngestRecycleManager(
        db,
        independentService,
        lifecycle,
        secret,
      );
      managers.push(manager);
      return manager;
    },
    async request() {
      const result = await service.requestReplacement(
        {
          reservationId,
          tenantId,
          resource: fixtureResource,
          workerFence: null,
        },
        "fatal",
      );
      if (result.kind !== "requested")
        throw new Error(`Replacement request failed: ${result.kind}`);
      return result.replacementId;
    },
  };
}

interface LifecycleOwner {
  candidate: IngestReplacementCandidate | null;
}

function lifecycle(
  gate?: r<(phase: string) => Promise<void>>,
  unknownAt: "destroyOld" | "createCandidate" | "verifyCandidate" | null = null,
  invalidVerification = false,
  owner: wr<LifecycleOwner> = { candidate: null },
): IngestWorkerLifecycle {
  let oldDestroyed = false;
  const candidate: IngestReplacementCandidate = {
    resource: {
      ...resource,
      workerId: "new-worker",
      machineId: "new-machine",
      volumeId: "new-volume",
      resourceGeneration: 2,
    },
    workerOrigin: "https://new-worker.example.test",
    wssPath: "/ingest",
    credentialDigest: ingestWorkerCredentialDigest(
      deriveIngestWorkerCredential(secret, {
        ...resource,
        workerId: "new-worker",
        machineId: "new-machine",
        volumeId: "new-volume",
        resourceGeneration: 2,
      }),
    ),
    creationReceiptId: "candidate-create-receipt",
  };
  const identify = (op: r<IngestLifecycleOperation>) => ({
    replacementId: op.replacementId,
    candidateOperationId: op.candidateOperationId,
    oldResource: op.old.resource,
  });
  const digest = createHash("sha256")
    .update("synthetic-lifecycle-evidence")
    .digest("hex");
  const pause = (phase: string) => gate?.(phase) ?? Promise.resolve();
  return {
    authorityId,
    async inspectOld(op: r<IngestLifecycleOperation>, signal: r<AbortSignal>) {
      await pause("inspectOld");
      if (signal.aborted) return { ...identify(op), kind: "unknown" };
      return oldDestroyed
        ? {
            ...identify(op),
            kind: "absent",
            destructionReceiptId: "old-destruction-receipt",
            verificationDigest: digest,
            verifiedAt: new Date().toISOString(),
          }
        : { ...identify(op), kind: "present" };
    },
    async destroyOld(op: r<IngestLifecycleOperation>, signal: r<AbortSignal>) {
      await pause("destroyOld");
      if (signal.aborted || unknownAt === "destroyOld")
        return { ...identify(op), kind: "unknown" };
      oldDestroyed = true;
      return { ...identify(op), kind: "acknowledged" };
    },
    async inspectCandidate(
      op: r<IngestLifecycleOperation>,
      signal: r<AbortSignal>,
    ) {
      await pause("inspectCandidate");
      if (signal.aborted) return { ...identify(op), kind: "unknown" };
      if (owner.candidate !== null)
        return {
          ...identify(op),
          kind: "candidate",
          candidate: owner.candidate,
        };
      return { ...identify(op), kind: "not_dispatched" };
    },
    async createCandidate(
      op: r<IngestLifecycleOperation>,
      signal: r<AbortSignal>,
    ) {
      await pause("createCandidate");
      if (signal.aborted) return { ...identify(op), kind: "unknown" };
      owner.candidate = candidate;
      if (unknownAt === "createCandidate")
        return { ...identify(op), kind: "unknown" };
      return { ...identify(op), kind: "candidate", candidate };
    },
    async verifyCandidate(
      op: r<IngestLifecycleOperation>,
      got: r<IngestReplacementCandidate>,
      signal: r<AbortSignal>,
    ) {
      await pause("verifyCandidate");
      if (signal.aborted || unknownAt === "verifyCandidate")
        return { ...identify(op), kind: "unknown" };
      if (invalidVerification) return { ...identify(op), kind: "invalid" };
      return {
        ...identify(op),
        kind: "verified",
        candidate: got,
        cleanReceiptId: "candidate-clean-receipt",
        verificationDigest: digest,
        verifiedAt: new Date().toISOString(),
      };
    },
  };
}

function countedLifecycle(
  adapter: r<IngestWorkerLifecycle>,
  counts: wr<{ create: number; verify: number }>,
): IngestWorkerLifecycle {
  return {
    ...adapter,
    async createCandidate(
      operation: r<IngestLifecycleOperation>,
      signal: r<AbortSignal>,
    ) {
      counts.create++;
      return adapter.createCandidate(operation, signal);
    },
    async verifyCandidate(
      operation: r<IngestLifecycleOperation>,
      candidate: r<IngestReplacementCandidate>,
      signal: r<AbortSignal>,
    ) {
      counts.verify++;
      return adapter.verifyCandidate(operation, candidate, signal);
    },
  };
}

test("replacement fences, destroys and atomically publishes a verified successor", async () => {
  const app = await fixture();
  const id = await app.request();
  const manager = app.manager(lifecycle());
  expect(await manager.runReplacement(id)).toEqual({ kind: "complete" });
  expect(
    (
      await app.control
        .selectFrom("ingest_reservations")
        .select("state")
        .where("id", "=", "recycle-reservation")
        .executeTakeFirst()
    )?.state,
  ).toBe("retired");
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["worker_id", "resource_generation", "state"])
      .where("id", "=", resource.slotId)
      .executeTakeFirst(),
  ).toMatchObject({
    worker_id: "new-worker",
    resource_generation: 2,
    state: "available",
  });
});

test("unknown destruction outcome keeps the reservation quarantined and capacity locked", async () => {
  const app = await fixture();
  const id = await app.request();
  const manager = app.manager(lifecycle(undefined, "destroyOld"));
  expect(await manager.runReplacement(id)).toEqual({ kind: "unknown" });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "failure_code"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toMatchObject({ phase: "destroying", failure_code: "destroy_unknown" });
  expect(
    (
      await app.control
        .selectFrom("ingest_reservations")
        .select("state")
        .where("id", "=", "recycle-reservation")
        .executeTakeFirst()
    )?.state,
  ).toBe("quarantined");
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", resource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("replacing");
});

for (const [unknownAt, expectedPhase, expectedFailure] of [
  ["createCandidate", "creating", "create_unknown"],
  ["verifyCandidate", "verifying", "create_unknown"],
] as const) {
  test(`unknown ${unknownAt} outcome leaves its phase locked`, async () => {
    const app = await fixture();
    const id = await app.request();
    const manager = app.manager(lifecycle(undefined, unknownAt));
    expect(await manager.runReplacement(id)).toEqual({ kind: "unknown" });
    expect(
      await app.control
        .selectFrom("ingest_replacements")
        .select(["phase", "create_dispatched_at", "failure_code"])
        .where("id", "=", id)
        .executeTakeFirst(),
    ).toMatchObject({ phase: expectedPhase, failure_code: expectedFailure });
    expect(
      (
        await app.control
          .selectFrom("ingest_worker_slots")
          .select("state")
          .where("id", "=", resource.slotId)
          .executeTakeFirst()
      )?.state,
    ).toBe("replacing");
  });
}

test("explicitly invalid clean verification keeps the candidate quarantined", async () => {
  const app = await fixture();
  const id = await app.request();
  const manager = app.manager(lifecycle(undefined, null, true));
  expect(await manager.runReplacement(id)).toEqual({
    kind: "invalid_evidence",
  });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "failure_code", "candidate_resource_payload"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toMatchObject({ phase: "verifying", failure_code: "candidate_invalid" });
  expect(
    (
      await app.control
        .selectFrom("ingest_reservations")
        .select("state")
        .where("id", "=", "recycle-reservation")
        .executeTakeFirst()
    )?.state,
  ).toBe("quarantined");
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", resource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("replacing");
});

test("verification evidence bound to another operation cannot publish", async () => {
  const app = await fixture();
  const id = await app.request();
  const base = lifecycle();
  const staleEvidence: IngestWorkerLifecycle = {
    ...base,
    async verifyCandidate(
      operation: r<IngestLifecycleOperation>,
      candidate: r<IngestReplacementCandidate>,
      signal: r<AbortSignal>,
    ) {
      const result = await base.verifyCandidate(operation, candidate, signal);
      return { ...result, replacementId: "stale-replacement-evidence" };
    },
  };
  const manager = app.manager(staleEvidence);
  expect(await manager.runReplacement(id)).toEqual({
    kind: "invalid_evidence",
  });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "failure_code"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toMatchObject({ phase: "verifying", failure_code: "identity_mismatch" });
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", resource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("replacing");
});

for (const staleField of ["worker_id", "credential_digest"] as const) {
  test(`a stale slot ${staleField} blocks candidate publication`, async () => {
    const app = await fixture();
    const id = await app.request();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve: r<() => void>) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve: r<() => void>) => {
      release = resolve;
    });
    const manager = app.manager(
      lifecycle(async (phase) => {
        if (phase === "verifyCandidate") {
          entered();
          await held;
        }
      }),
    );
    const running = manager.runReplacement(id);
    await started;
    await app.control
      .updateTable("ingest_worker_slots")
      .set(
        staleField === "worker_id"
          ? { worker_id: "replacement-changed-worker" }
          : { credential_digest: "0".repeat(64) },
      )
      .where("id", "=", resource.slotId)
      .execute();
    release();
    expect(await running).toEqual({ kind: "stale_claim" });
    expect(
      await app.control
        .selectFrom("ingest_replacements")
        .select("phase")
        .where("id", "=", id)
        .executeTakeFirst(),
    ).toMatchObject({ phase: "verifying" });
    expect(
      (
        await app.control
          .selectFrom("ingest_reservations")
          .select("state")
          .where("id", "=", "recycle-reservation")
          .executeTakeFirst()
      )?.state,
    ).toBe("quarantined");
  });
}

test("claim fence exhaustion rejects before calling the lifecycle", async () => {
  const app = await fixture();
  const id = await app.request();
  await app.control
    .updateTable("ingest_replacements")
    .set({ claim_fence: Number.MAX_SAFE_INTEGER })
    .where("id", "=", id)
    .execute();
  const counts = { create: 0, verify: 0 };
  const manager = app.manager(countedLifecycle(lifecycle(), counts));
  expect(await manager.runReplacement(id)).toEqual({ kind: "unavailable" });
  expect(counts).toEqual({ create: 0, verify: 0 });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "claim_fence", "failure_code"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toMatchObject({
    phase: "destroying",
    claim_fence: Number.MAX_SAFE_INTEGER,
  });
  expect(
    (
      await app.control
        .selectFrom("ingest_replacements")
        .select("failure_code")
        .where("id", "=", id)
        .executeTakeFirst()
    )?.failure_code,
  ).toBeNull();
});

test("resource generation exhaustion rejects before calling the lifecycle", async () => {
  const app = await fixture(Number.MAX_SAFE_INTEGER);
  const id = await app.request();
  const counts = { create: 0, verify: 0 };
  const manager = app.manager(countedLifecycle(lifecycle(), counts));
  expect(await manager.runReplacement(id)).toEqual({ kind: "unavailable" });
  expect(counts).toEqual({ create: 0, verify: 0 });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "old_resource_generation", "failure_code"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toMatchObject({
    phase: "destroying",
    old_resource_generation: Number.MAX_SAFE_INTEGER,
    failure_code: "generation_exhausted",
  });
});

test("failed final publication rolls back retirement, slot replacement, and phase", async () => {
  const app = await fixture();
  const id = await app.request();
  let failedSlotPublication = false;
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (
        args.node.kind === "UpdateQueryNode" &&
        JSON.stringify(args.node).includes("ingest_worker_slots") &&
        !failedSlotPublication
      ) {
        failedSlotPublication = true;
        throw new Error("Injected final slot publication failure");
      }
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      return args.result;
    },
  };
  const manager = new IngestRecycleManager(
    app.control.withPlugin(plugin),
    app.service,
    lifecycle(),
    secret,
  );
  managers.push(manager);
  expect(await manager.runReplacement(id)).toEqual({ kind: "unknown" });
  expect(failedSlotPublication).toBe(true);
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("state")
      .where("id", "=", "recycle-reservation")
      .executeTakeFirst(),
  ).toMatchObject({ state: "quarantined" });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["worker_id", "state"])
      .where("id", "=", resource.slotId)
      .executeTakeFirst(),
  ).toMatchObject({ worker_id: resource.workerId, state: "replacing" });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "failure_code"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toMatchObject({ phase: "verifying", failure_code: "candidate_invalid" });

  expect(await manager.runReplacement(id)).toEqual({ kind: "complete" });
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("state")
      .where("id", "=", "recycle-reservation")
      .executeTakeFirst(),
  ).toMatchObject({ state: "retired" });
});

test("a reconstructed manager resumes the durable destroying phase", async () => {
  const app = await fixture();
  const id = await app.request();
  const first = app.manager(lifecycle());
  await first.close();
  const restarted = app.manager(lifecycle());
  expect(await restarted.runReplacement(id)).toEqual({ kind: "complete" });
  expect(
    (
      await app.control
        .selectFrom("ingest_replacements")
        .select("phase")
        .where("id", "=", id)
        .executeTakeFirst()
    )?.phase,
  ).toBe("complete");
});

test("a reconstructed creating phase preserves correlation and never repeats dispatched creation", async () => {
  const app = await fixture();
  const id = await app.request();
  const counts = { create: 0, verify: 0 };
  const owner: LifecycleOwner = { candidate: null };
  const first = app.manager(
    countedLifecycle(
      lifecycle(undefined, "createCandidate", false, owner),
      counts,
    ),
  );
  expect(await first.runReplacement(id)).toEqual({ kind: "unknown" });
  const before = await app.control
    .selectFrom("ingest_replacements")
    .select(["candidate_operation_id", "create_dispatched_at", "phase"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  expect(before.phase).toBe("creating");
  expect(before.create_dispatched_at).not.toBeNull();
  await first.close();

  const restarted = app.manager(
    countedLifecycle(lifecycle(undefined, null, false, owner), counts),
  );
  expect(await restarted.runReplacement(id)).toEqual({ kind: "complete" });
  const after = await app.control
    .selectFrom("ingest_replacements")
    .select(["candidate_operation_id", "create_dispatched_at", "phase"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  expect(after).toMatchObject({
    candidate_operation_id: before.candidate_operation_id,
    create_dispatched_at: before.create_dispatched_at,
    phase: "complete",
  });
  expect(counts).toEqual({ create: 1, verify: 1 });
});

test("a reconstructed verifying phase reuses the saved candidate and does not create again", async () => {
  const app = await fixture();
  const id = await app.request();
  const counts = { create: 0, verify: 0 };
  const first = app.manager(
    countedLifecycle(lifecycle(undefined, "verifyCandidate"), counts),
  );
  expect(await first.runReplacement(id)).toEqual({ kind: "unknown" });
  const before = await app.control
    .selectFrom("ingest_replacements")
    .select(["candidate_operation_id", "candidate_resource_payload", "phase"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  expect(before.phase).toBe("verifying");
  await first.close();

  const restarted = app.manager(countedLifecycle(lifecycle(), counts));
  expect(await restarted.runReplacement(id)).toEqual({ kind: "complete" });
  const after = await app.control
    .selectFrom("ingest_replacements")
    .select(["candidate_operation_id", "candidate_resource_payload", "phase"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  expect(after).toMatchObject({
    candidate_operation_id: before.candidate_operation_id,
    candidate_resource_payload: before.candidate_resource_payload,
    phase: "complete",
  });
  expect(counts).toEqual({ create: 1, verify: 2 });
});

test("a stale claimant cannot publish after its claim is taken over", async () => {
  const app = await fixture();
  const id = await app.request();
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve: r<() => void>) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve: r<() => void>) => {
    release = resolve;
  });
  const manager = app.manager(
    lifecycle(async (phase) => {
      if (phase === "inspectOld") {
        entered();
        await held;
      }
    }),
  );
  const running = manager.runReplacement(id);
  await started;
  await app.control
    .updateTable("ingest_replacements")
    .set({
      claim_id: "successor-claim",
      claim_fence: 2,
      claim_expires_at: new Date(Date.now() + 30_000).toISOString(),
      failure_code: "create_unknown",
    })
    .where("id", "=", id)
    .execute();
  release();
  expect(await running).toEqual({ kind: "stale_claim" });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "claim_id", "claim_fence", "failure_code"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toMatchObject({
    phase: "destroying",
    claim_id: "successor-claim",
    claim_fence: 2,
    failure_code: "create_unknown",
  });
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", resource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("replacing");
});

test("an independent manager takes over an expired claim before old callbacks return", async () => {
  const app = await fixture();
  const id = await app.request();
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve: r<() => void>) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve: r<() => void>) => {
    release = resolve;
  });
  const first = app.manager(
    lifecycle(async (phase) => {
      if (phase === "inspectOld") {
        entered();
        await held;
      }
    }),
  );
  const oldRun = first.runReplacement(id);
  await started;
  await app.control
    .updateTable("ingest_replacements")
    .set({ claim_expires_at: new Date(0).toISOString() })
    .where("id", "=", id)
    .execute();
  const second = await app.independentManager(lifecycle());
  expect(await second.runReplacement(id)).toEqual({ kind: "complete" });
  release();
  expect(await oldRun).toEqual({ kind: "stale_claim" });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["worker_id", "resource_generation", "state"])
      .where("id", "=", resource.slotId)
      .executeTakeFirst(),
  ).toMatchObject({
    worker_id: "new-worker",
    resource_generation: 2,
    state: "available",
  });
});

test("independent duplicate managers honor one unexpired claim and create once", async () => {
  const app = await fixture();
  const id = await app.request();
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve: r<() => void>) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve: r<() => void>) => {
    release = resolve;
  });
  const owner: LifecycleOwner = { candidate: null };
  const firstCounts = { create: 0, verify: 0 };
  const first = app.manager(
    countedLifecycle(
      lifecycle(
        async (phase) => {
          if (phase === "createCandidate") {
            entered();
            await held;
          }
        },
        null,
        false,
        owner,
      ),
      firstCounts,
    ),
  );
  const firstRun = first.runReplacement(id);
  await started;
  const duplicateCounts = { create: 0, verify: 0 };
  const duplicate = await app.independentManager(
    countedLifecycle(lifecycle(undefined, null, false, owner), duplicateCounts),
  );
  expect(await duplicate.runReplacement(id)).toEqual({ kind: "stale_claim" });
  expect(duplicateCounts).toEqual({ create: 0, verify: 0 });
  release();
  expect(await firstRun).toEqual({ kind: "complete" });
  expect(firstCounts).toEqual({ create: 1, verify: 1 });
});

for (const [heldPhase, expectedPhase, takeoverUnknownAt, expectedFailure] of [
  ["createCandidate", "creating", "createCandidate", "create_unknown"],
  ["verifyCandidate", "verifying", "verifyCandidate", "create_unknown"],
] as const) {
  test(`a late ${heldPhase} callback cannot overwrite its takeover failure`, async () => {
    const app = await fixture();
    const id = await app.request();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve: r<() => void>) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve: r<() => void>) => {
      release = resolve;
    });
    const first = app.manager(
      lifecycle(async (phase) => {
        if (phase === heldPhase) {
          entered();
          await held;
        }
      }),
    );
    const oldRun = first.runReplacement(id);
    await started;
    await app.control
      .updateTable("ingest_replacements")
      .set({ claim_expires_at: new Date(0).toISOString() })
      .where("id", "=", id)
      .execute();
    const second = await app.independentManager(
      lifecycle(undefined, takeoverUnknownAt),
    );
    expect(await second.runReplacement(id)).toEqual({ kind: "unknown" });
    release();
    expect(await oldRun).toEqual({ kind: "stale_claim" });
    expect(
      await app.control
        .selectFrom("ingest_replacements")
        .select(["phase", "failure_code", "claim_fence"])
        .where("id", "=", id)
        .executeTakeFirst(),
    ).toMatchObject({
      phase: expectedPhase,
      failure_code: expectedFailure,
      claim_fence: 2,
    });
  });
}

test("a changed owner registry digest fails closed before destruction", async () => {
  const app = await fixture();
  const id = await app.request();
  await app.control
    .updateTable("tenant_operations")
    .set({ provision_provider_database_id: "different-provider-db" })
    .where("tenant_id", "=", tenantId)
    .execute();
  const manager = app.manager(lifecycle());
  expect(await manager.runReplacement(id)).toEqual({ kind: "stale_claim" });
  expect(
    (
      await app.control
        .selectFrom("ingest_replacements")
        .select("phase")
        .where("id", "=", id)
        .executeTakeFirst()
    )?.phase,
  ).toBe("destroying");
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", resource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("replacing");
});

test("close aborts a manager run but drains its actual lifecycle promise before releasing ownership", async () => {
  const app = await fixture();
  const id = await app.request();
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve: r<() => void>) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve: r<() => void>) => {
    release = resolve;
  });
  const manager = app.manager(
    lifecycle(async (phase) => {
      if (phase === "destroyOld") {
        entered();
        await held;
      }
    }),
  );
  const running = manager.runReplacement(id);
  await started;
  const closing = manager.close();
  let settled = false;
  void closing.then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  expect(
    () =>
      new IngestRecycleManager(app.control, app.service, lifecycle(), secret),
  ).toThrow("Ingest replacement manager unavailable");
  release();
  await closing;
  expect(await running).toEqual({ kind: "unknown" });
  expect(
    (
      await app.control
        .selectFrom("ingest_replacements")
        .select("failure_code")
        .where("id", "=", id)
        .executeTakeFirst()
    )?.failure_code,
  ).toBeNull();
  expect(
    new IngestRecycleManager(app.control, app.service, lifecycle(), secret),
  ).toBeDefined();
});

test("close drains a pending bounded reconciliation page query", async () => {
  const app = await fixture();
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve: r<() => void>) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve: r<() => void>) => {
    release = resolve;
  });
  let holdNextResult = true;
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (holdNextResult) {
        holdNextResult = false;
        entered();
        await held;
      }
      return args.result;
    },
  };
  const manager = new IngestRecycleManager(
    app.control.withPlugin(plugin),
    app.service,
    lifecycle(),
    secret,
  );
  managers.push(manager);
  const page = manager.reconcilePendingReplacements("", "\uffff");
  await started;
  const closing = manager.close();
  let settled = false;
  void closing.then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  release();
  await closing;
  expect(await page).toMatchObject({ kind: "page", count: 0 });
});
