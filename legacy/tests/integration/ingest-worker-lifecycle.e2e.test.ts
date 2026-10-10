import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
const inheritedValues = new Map<string, string | undefined>();

afterEach(async () => {
  for (const [name, value] of inheritedValues) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  inheritedValues.clear();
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

async function runLifecycleIntegration(realWorkerMode: boolean): Promise<void> {
  const root = await makeTempDir("telephone-local-lifecycle-");
  rootDirectories.push(root);
  const expectedProviderKey = "synthetic-local-provider-key-for-launch-test";
  let realWorker:
    | {
        entrypointPath: string;
        openAIKey: string;
        providerJournalPath: string;
        providerModePath: string;
      }
    | undefined;
  let launchMarkerPath: ((workerId: string) => string) | undefined;
  let modeMarker: string | undefined;
  let journalIdentity: { device: number; inode: number } | undefined;
  if (realWorkerMode) {
    const providerJournalPath = join(root, "provider-journal.bin");
    writeFileSync(providerJournalPath, "synthetic local journal header\n", {
      mode: 0o600,
    });
    const identity = lstatSync(providerJournalPath);
    journalIdentity = { device: identity.dev, inode: identity.ino };
    const providerModePath = join(root, "provider-mode.json");
    modeMarker = JSON.stringify({
      version: 1,
      runId: "synthetic-local-worker-probe",
      journalDevice: identity.dev,
      journalInode: identity.ino,
      enabledAt: new Date().toISOString(),
    });
    writeFileSync(providerModePath, modeMarker, { mode: 0o600, flag: "wx" });
    const entrypointPath = join(root, "local-worker-probe.ts");
    const localWorkerEntry = fileURLToPath(
      new URL("../fixtures/ingest-local-worker.ts", import.meta.url),
    );
    launchMarkerPath = (workerId) =>
      `${providerModePath}.${workerId}.launch.json`;
    writeFileSync(
      entrypointPath,
      `import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { startLocalIngestWorker } from ${JSON.stringify(localWorkerEntry)};
const env = process.env;
const worker = startLocalIngestWorker(env);
const journal = lstatSync(env.LOCAL_PROVIDER_JOURNAL_PATH ?? "");
const marker = {
  providerJournalPath: env.LOCAL_PROVIDER_JOURNAL_PATH,
  providerModePath: env.LOCAL_PROVIDER_MODE_PATH,
  providerModeContents: readFileSync(env.LOCAL_PROVIDER_MODE_PATH ?? "", "utf8"),
  expectedJournalDevice: env.LOCAL_PROVIDER_JOURNAL_DEVICE,
  expectedJournalInode: env.LOCAL_PROVIDER_JOURNAL_INODE,
  observedJournalDevice: String(journal.dev),
  observedJournalInode: String(journal.ino),
  openAIKeyDigest: createHash("sha256").update(env.OPENAI_API_KEY ?? "").digest("hex"),
  slotId: env.INGEST_SLOT_ID,
  workerId: env.INGEST_WORKER_ID,
  machineId: env.FLY_MACHINE_ID,
  volumeId: env.INGEST_VOLUME_ID,
  resourceGeneration: env.INGEST_RESOURCE_GENERATION,
  credentialDigest: createHash("sha256").update(env.INGEST_WORKER_CREDENTIAL ?? "").digest("hex"),
  inheritedNames: ["LOCAL_LIFECYCLE_PARENT_SENTINEL", "FLY_APP_NAME", "FLY_API_TOKEN", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"].filter((name) => Object.hasOwn(env, name)),
};
writeFileSync(env.LOCAL_PROVIDER_MODE_PATH + "." + env.INGEST_WORKER_ID + ".launch.json", JSON.stringify(marker), { mode: 0o600, flag: "wx" });
process.once("SIGTERM", () => { void worker.close(); });
process.once("SIGINT", () => { void worker.close(); });
console.log("LISTENING " + worker.server.url);
`,
      { mode: 0o600, flag: "wx" },
    );
    realWorker = {
      entrypointPath,
      openAIKey: expectedProviderKey,
      providerJournalPath,
      providerModePath,
    };
    for (const name of [
      "LOCAL_LIFECYCLE_PARENT_SENTINEL",
      "FLY_APP_NAME",
      "FLY_API_TOKEN",
      "TURSO_DATABASE_URL",
      "TURSO_AUTH_TOKEN",
    ]) {
      inheritedValues.set(name, process.env[name]);
      process.env[name] = `synthetic-parent-${name}`;
    }
  }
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
    ...(realWorker === undefined ? {} : { realWorker }),
  });
  lifecycles.push(lifecycleOwner);
  await lifecycleOwner.startOldWorker(resource);
  if (realWorker !== undefined) {
    const markerPath = launchMarkerPath?.(resource.workerId);
    if (markerPath === undefined)
      throw new Error("Configured worker launch marker path missing");
    const launchMarker = JSON.parse(readFileSync(markerPath, "utf8"));
    expect(launchMarker).toMatchObject({
      providerJournalPath: realWorker.providerJournalPath,
      providerModePath: realWorker.providerModePath,
      providerModeContents: modeMarker,
      expectedJournalDevice: String(journalIdentity?.device),
      expectedJournalInode: String(journalIdentity?.inode),
      observedJournalDevice: String(journalIdentity?.device),
      observedJournalInode: String(journalIdentity?.inode),
      openAIKeyDigest: createHash("sha256")
        .update(expectedProviderKey)
        .digest("hex"),
      slotId: resource.slotId,
      workerId: resource.workerId,
      machineId: resource.machineId,
      volumeId: resource.volumeId,
      resourceGeneration: String(resource.resourceGeneration),
      credentialDigest: ingestWorkerCredentialDigest(
        deriveIngestWorkerCredential(secret, resource),
      ),
      inheritedNames: [],
    });
  }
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
  if (realWorker !== undefined) {
    const markerPath = launchMarkerPath?.(slot.worker_id);
    if (markerPath === undefined)
      throw new Error("Configured candidate launch marker path missing");
    const launchMarker = JSON.parse(readFileSync(markerPath, "utf8"));
    expect(launchMarker).toMatchObject({
      providerJournalPath: realWorker.providerJournalPath,
      providerModePath: realWorker.providerModePath,
      providerModeContents: modeMarker,
      expectedJournalDevice: String(journalIdentity?.device),
      expectedJournalInode: String(journalIdentity?.inode),
      observedJournalDevice: String(journalIdentity?.device),
      observedJournalInode: String(journalIdentity?.inode),
      openAIKeyDigest: createHash("sha256")
        .update(expectedProviderKey)
        .digest("hex"),
      slotId: resource.slotId,
      workerId: slot.worker_id,
      machineId: slot.machine_id,
      volumeId: slot.volume_id,
      resourceGeneration: String(slot.resource_generation),
      credentialDigest: slot.credential_digest,
      inheritedNames: [],
    });
  }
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
}

test(
  "actual child and scratch replacement retains old history and published successor",
  async () => runLifecycleIntegration(false),
  30_000,
);

test(
  "configured real worker receives only explicit local provider and identity settings",
  async () => runLifecycleIntegration(true),
  30_000,
);
