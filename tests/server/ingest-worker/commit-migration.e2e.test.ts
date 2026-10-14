import { tenantMigrationJob } from "@server/api/jobs/migrate-tenant";
import type { ControlDb } from "@server/common/control-db/client";
import { API_RETRY_ATTEMPTS } from "@server/ingest-worker/limits";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extractionKeyOf } from "../../support/commit-results";
import {
  LATEST_TENANT_SCHEMA,
  migrateFileTenants,
} from "../../support/tenant-db-fixture";
import type { PrivateCall } from "../../support/previous-release";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  machineEvents,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";
import { jobRow } from "../../support/worker-job";

// The production worker process with a fake extraction; its synthetic window needs no device.
const WORKER = fileURLToPath(
  new URL("../../support/commit-worker.ts", import.meta.url),
);
// Heartbeats run every second of real time; the manual clock moves only by the test's one tick, so the lease holds.
const LEASE_MS = 3000;
// The API's wait for a tenant's migration, sent as `Retry-After: 1`.
const MIGRATION_WAIT_MS = 1000;
const signal = new AbortController().signal;
const TENANT = "tenant-at-version-1";
const CHAT = { ...SYNTHETIC_CHAT, conversationId: "commit-migration" };

/** Every commit answer, in order. */
function commits(calls: readonly r<PrivateCall>[]) {
  return calls.filter((call) => call.route === "commit");
}

/**
 * A tenant at version 1 with the job's chat. Its control row is not `ready`,
 * so the fleet's own sweep leaves it to the test.
 */
async function seedVersionOneTenant(control: ControlDb, tenantsRoot: string) {
  await migrateFileTenants(tenantsRoot, [TENANT], 1);
  await control.run(
    control.db.insertInto("tenants").values({
      user_id: TENANT,
      db_name: TENANT,
      db_host: null,
      schema_version: 1,
      state: "pending",
    }),
  );
  await control.run(
    control.db.insertInto("chats").values({
      id: `${TENANT}-chat`,
      owner_tenant_id: TENANT,
      chat_key: chatKeyOf(CHAT),
      network: CHAT.network,
      account_id: CHAT.accountId,
      realm_id: null,
      conversation_id: CHAT.conversationId,
    }),
  );
}

/** What the tenant holds after the job: receipts, sources and fences. */
function tenantRows(tenantsRoot: string) {
  const tenant = new Database(join(tenantsRoot, `${TENANT}.db`), {
    readonly: true,
  });
  try {
    return {
      receipts: tenant
        .query("SELECT extraction_key FROM processing_receipts")
        .all(),
      sources: tenant
        .query("SELECT COUNT(*) AS count FROM source_messages")
        .get(),
      fences: tenant.query("SELECT generation FROM write_fences").all(),
    };
  } finally {
    tenant.close();
  }
}

test("a commit whose tenant migration is held past the worker's old retry window waits it out under its lease and lands once at attempt 1", async () => {
  // A rolling deploy: the previous release (writes version 1) takes the claim, the current one (writes the
  // latest schema) the commit, and the version 1 tenant's migration is queued behind the fleet's others.
  const api = await startWorkerApi({
    machines: localMachines(WORKER, { COMMIT_WINDOW: "none" }),
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 600_000,
    schemaRange: { oldestSchema: 1, readerVersion: LATEST_TENANT_SCHEMA },
    tenantMigrationWaitMs: MIGRATION_WAIT_MS,
    previousRelease: {
      schemaRange: { oldestSchema: 1, readerVersion: 1 },
      routes: ["claim"],
    },
  });
  try {
    await seedVersionOneTenant(api.control, api.tenantsRoot);
    // The fleet's job for the tenant runs only once the test moves the clock; commits find it queued.
    const migration = await api.jobs.enqueue(
      {
        ...tenantMigrationJob(TENANT, LATEST_TENANT_SCHEMA),
        runAfter: api.clock.now() + 1,
      },
      signal,
    );
    const window = windowDescriptor(syntheticEvents(4, 1, CHAT), 1, CHAT);
    const enqueued = await api.jobs.enqueue(
      {
        kind: "window",
        idempotencyKey: `window-${window.digest}`,
        priority: 0,
        payload: { tenantId: TENANT, ...window, uploadLockGeneration: 1 },
      },
      signal,
    );
    if (enqueued.kind !== "enqueued" || migration.kind !== "enqueued")
      throw new Error("Jobs not enqueued");
    // One refusal more than the old client's whole retry budget.
    await api.until(
      async () =>
        commits(api.privateCalls).filter((call) => call.status === 503).length >
        API_RETRY_ATTEMPTS,
    );
    api.clock.advance(1);
    await api.until(
      async () => (await jobRow(api, enqueued.jobId)).state !== "leased",
    );
    expect(await jobRow(api, enqueued.jobId)).toEqual({
      state: "succeeded",
      attempt: 1,
      error_code: null,
    });

    const answers = commits(api.privateCalls);
    const refused = answers.slice(0, -1);
    expect(refused.length).toBeGreaterThan(API_RETRY_ATTEMPTS);
    for (const call of refused)
      expect(call).toMatchObject({
        release: "current",
        status: 503,
        retryAfter: "1",
      });
    expect(answers.at(-1)).toMatchObject({ release: "current", status: 200 });
    // Each wait honoured Retry-After, and together they outlasted the old window of about 3 s.
    for (let index = 1; index < answers.length; index++)
      expect(answers[index]!.at - answers[index - 1]!.at).toBeGreaterThan(950);
    expect(answers.at(-1)!.at - answers[0]!.at).toBeGreaterThan(
      API_RETRY_ATTEMPTS * MIGRATION_WAIT_MS,
    );
    // The previous release fenced the version 1 tenant; heartbeats kept the lease while the commit waited.
    expect(
      api.privateCalls
        .filter((call) => call.route === "claim")
        .map(({ release, status }) => ({ release, status })),
    ).toEqual([{ release: "previous", status: 200 }]);
    const waiting = api.privateCalls.filter(
      (call) =>
        call.route === "heartbeat" &&
        call.at > answers[0]!.at &&
        call.at < answers.at(-1)!.at,
    );
    expect(waiting.length).toBeGreaterThanOrEqual(2);
    expect(waiting.every((call) => call.status === 200)).toBe(true);

    // One tenant batch: one receipt for the window, its sources once, the claim's fence.
    expect(tenantRows(api.tenantsRoot)).toEqual({
      receipts: [{ extraction_key: extractionKeyOf(window) }],
      sources: { count: 4 },
      fences: [{ generation: 1 }],
    });
    const applied = api.lines
      .map((line) => JSON.parse(line) as { event: string; state?: string })
      .filter((line) => line.event === "commit.applied")
      .map((line) => line.state);
    expect(applied.filter((state) => state !== "schema_migrating")).toEqual([
      "committed",
    ]);
    expect(
      await api.control.db
        .selectFrom("jobs")
        .select(["state", "attempt"])
        .where("kind", "=", "migrate_tenant")
        .where("tenant_id", "=", TENANT)
        .execute(),
    ).toEqual([{ state: "succeeded", attempt: 1 }]);
    await api.until(async () =>
      machineEvents(api.machinesRoot).some(
        (event) => event.kind === "stopped" && event.exit_code === 0,
      ),
    );
  } finally {
    await api.cleanup();
  }
}, 60_000);
