import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Kysely } from "kysely";
import {
  IngestResource,
  ingestResourceKey,
} from "@telephone/contracts/control";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import { IngestRecycleManager } from "../../packages/control/src/recycle.js";
import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
} from "../../packages/control/src/ingest-worker-credentials.js";
import { TENANT_SCHEMA_VERSION } from "../../packages/control/src/tenants.js";
import type {
  TursoDatabase,
  TursoProvider,
} from "../../packages/control/src/turso.js";
import { createLocalIngestWorkerLifecycle } from "../fixtures/ingest-local-lifecycle.js";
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

const secret = "synthetic-local-lifecycle-secret-with-sufficient-length";
const authorityId = "actual-local-worker-authority";
const tenantId = "actual-local-lifecycle-tenant";
const databaseName = "actual-local-lifecycle-owner";
const organization = "actual-local-organization";
const group = "actual-local-group";
const hostname = "actual-local-lifecycle.turso.io";
const resource = IngestResource.assert({
  slotId: "actual-local-slot",
  workerId: "actual-local-old-worker",
  machineId: "actual-local-old-machine",
  volumeId: "actual-local-old-volume",
  resourceGeneration: 1,
});

const rootDirectories: string[] = [];
const controls: Kysely<ControlSchema>[] = [];
const owners: Kysely<TenantSchema>[] = [];
const services: IngestReservationService[] = [];
const managers: IngestRecycleManager[] = [];
const lifecycles: Array<ReturnType<typeof createLocalIngestWorkerLifecycle>> =
  [];

afterEach(async () => {
  for (const manager of managers) await manager.close();
  for (const service of services) await service.close();
  for (const lifecycle of lifecycles) await lifecycle.close();
  for (const owner of owners) await owner.destroy();
  for (const control of controls) await control.destroy();
  for (const directory of rootDirectories)
    rmSync(directory, { recursive: true, force: true });
  managers.length = 0;
  services.length = 0;
  lifecycles.length = 0;
  owners.length = 0;
  controls.length = 0;
  rootDirectories.length = 0;
});

test("actual child and scratch replacement retains old history and published successor", async () => {
  const root = mkdtempSync(join("/private/tmp", "telephone-local-lifecycle-"));
  rootDirectories.push(root);
  const control = await openControlDatabase(`file:${join(root, "control.db")}`);
  controls.push(control);
  await migrateControl(control);
  const ownerPath = join(root, `${databaseName}.db`);
  const owner = await openTenantDatabase(
    `file:${ownerPath}`,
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
      operation_id: "actual-local-provision-operation",
      generation: 1,
      state: "ready",
      error_code: null,
      updated_at: now,
      provision_expected_organization_id: organization,
      provision_expected_group_name: group,
      provision_provider_database_id: "actual-local-provider-db",
      provision_provider_database_name: databaseName,
      provision_provider_hostname: hostname,
      provision_provider_organization_id: organization,
      provision_provider_group_name: group,
    })
    .execute();
  const provider: TursoProvider = {
    async inspect(name): Promise<TursoDatabase | null> {
      return { id: "actual-local-provider-db", name, hostname, group };
    },
    async create(): Promise<never> {
      throw new Error("Provider creation outside local lifecycle integration");
    },
    async mint(): Promise<string> {
      return "synthetic-owner-token";
    },
  };
  const service = new IngestReservationService(
    control,
    provider,
    { organization, group, managementToken: "synthetic-management-token" },
    secret,
    async () => {
      const db = await openTenantDatabase(
        `file:${ownerPath}`,
        "synthetic-owner-token",
      );
      owners.push(db);
      return db;
    },
    async () => {
      throw new Error("Worker activation outside local lifecycle integration");
    },
    "https://localhost:4443",
  );
  services.push(service);
  await control
    .insertInto("ingest_worker_slots")
    .values({
      id: resource.slotId,
      worker_id: resource.workerId,
      machine_id: resource.machineId,
      volume_id: resource.volumeId,
      resource_generation: resource.resourceGeneration,
      worker_origin: "https://127.0.0.1:4444",
      wss_path: "/ingest",
      lifecycle_authority_id: authorityId,
      clean_receipt_id: "actual-local-old-clean-receipt",
      verified_at: now,
      credential_digest: ingestWorkerCredentialDigest(
        deriveIngestWorkerCredential(secret, resource),
      ),
      state: "reserving",
    })
    .execute();
  await control
    .insertInto("ingest_reservations")
    .values({
      id: "actual-local-old-reservation",
      tenant_id: tenantId,
      slot_id: resource.slotId,
      resource_payload: ingestResourceKey(resource),
      state: "reserving",
      worker_fence: null,
      created_at: now,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      activation_receipt: null,
    })
    .execute();

  const sentinel = join(root, "neighbor-sentinel.txt");
  writeFileSync(sentinel, "preserve neighboring owner data", { mode: 0o600 });
  const lifecycleOwner = createLocalIngestWorkerLifecycle({
    authorityId,
    credentialSecret: secret,
    controlOrigin: "https://localhost:4443",
    rootDirectory: root,
  });
  lifecycles.push(lifecycleOwner);
  await lifecycleOwner.startOldWorker(resource);
  const oldDirectoryBefore = lifecycleOwner.ownedDirectories();

  const requested = await service.requestReplacement(
    {
      reservationId: "actual-local-old-reservation",
      tenantId,
      resource,
      workerFence: null,
    },
    "fatal",
  );
  expect(requested.kind).toBe("requested");
  if (requested.kind !== "requested")
    throw new Error("Replacement request missing");
  const manager = new IngestRecycleManager(
    control,
    service,
    lifecycleOwner.lifecycle,
    secret,
  );
  managers.push(manager);
  expect(await manager.runReplacement(requested.replacementId)).toEqual({
    kind: "complete",
  });

  const replacement = await control
    .selectFrom("ingest_replacements")
    .selectAll()
    .where("id", "=", requested.replacementId)
    .executeTakeFirstOrThrow();
  const retired = await control
    .selectFrom("ingest_reservations")
    .selectAll()
    .where("id", "=", "actual-local-old-reservation")
    .executeTakeFirstOrThrow();
  const slot = await control
    .selectFrom("ingest_worker_slots")
    .selectAll()
    .where("id", "=", resource.slotId)
    .executeTakeFirstOrThrow();
  expect(replacement.phase).toBe("complete");
  expect(retired.state).toBe("retired");
  expect(retired.resource_payload).toBe(ingestResourceKey(resource));
  expect(slot.state).toBe("available");
  expect(slot.resource_generation).toBe(2);
  expect(slot.worker_id).not.toBe(resource.workerId);
  expect(oldDirectoryBefore).toHaveLength(1);
  expect(existsSync(oldDirectoryBefore[0]!)).toBe(false);
  expect(existsSync(sentinel)).toBe(true);

  const candidateDirectories = lifecycleOwner
    .ownedDirectories()
    .filter((path) => existsSync(path));
  expect(candidateDirectories).toHaveLength(1);
  const candidateScratch = join(candidateDirectories[0]!, "scratch");
  expect(existsSync(candidateScratch)).toBe(true);
  await manager.close();
  // A successfully published child remains alive until its owner performs teardown.
  expect(existsSync(candidateDirectories[0]!)).toBe(true);
  expect(existsSync(sentinel)).toBe(true);
  const closeOne = lifecycleOwner.close();
  const closeTwo = lifecycleOwner.close();
  expect(closeOne).toBe(closeTwo);
  await Promise.all([closeOne, closeTwo]);
  expect(existsSync(candidateDirectories[0]!)).toBe(false);
  expect(existsSync(sentinel)).toBe(true);
}, 30_000);
