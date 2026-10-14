import { createCapability } from "@server/common/jobs/capability";
import { expect, test } from "bun:test";
import { CAPABILITY_SECRET } from "../../support/machine-manager-fixture";
import {
  LATEST_TENANT_SCHEMA,
  migrateFileTenants,
} from "../../support/tenant-db-fixture";
import { holdUploadLock, seedStreamChat } from "../../support/window-streams";
import type { ControlDb } from "@server/common/control-db/client";
import {
  fakeMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  registerDevice,
  requestTicket,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";

const LEASE_MS = 900;

/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
type Handles = Readonly<{
  control: ControlDb;
  jobs: WorkerApi["jobs"];
  until: WorkerApi["until"];
  clock: Readonly<WorkerApi["clock"]>;
  privateUrl: WorkerApi["privateUrl"];
  users: readonly Readonly<{ userId: string }>[];
  tenantId: string;
  groupId: string;
}>;

function startApi() {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 60_000,
  });
}

async function enqueue(api: Handles, tenant: number, seq: number) {
  // Each job gets its own chat, so no job waits behind another's fence.
  const chat = { ...SYNTHETIC_CHAT, conversationId: `routes-${seq}` };
  const window = windowDescriptor(syntheticEvents(3, seq, chat), seq, chat);
  const result = await api.jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `routes-${tenant}-${seq}`,
      priority: 0,
      payload: {
        tenantId: api.users[tenant]!.userId,
        ...window,
        uploadLockGeneration: 1,
      },
    },
    new AbortController().signal,
  );
  if (result.kind !== "enqueued") throw new Error("Job not enqueued");
  return { jobId: result.jobId, window, chat };
}

/** Waits for the machine manager to give the job a (fake) machine. */
async function assigned(api: Handles, jobId: string) {
  let machineId = "";
  await api.until(async () => {
    const row = await api.control.db
      .selectFrom("worker_machines")
      .select("machine_id")
      .where("job_id", "=", jobId)
      .where("state", "in", ["assigned", "running"])
      .executeTakeFirst();
    machineId = row?.machine_id ?? "";
    return row !== undefined;
  });
  return machineId;
}

function worker(api: Handles, jobId: string, machineId: string) {
  const token = createCapability(CAPABILITY_SECRET, api.clock).mint({
    jobId,
    machineId,
    expiresAt: api.clock.now() + 3_600_000,
  });
  return async (path: string, body: unknown, capability = token) => {
    const response = await fetch(
      `${api.privateUrl()}/internal/v2/jobs/${jobId}/${path}`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${capability}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    return {
      status: response.status,
      body: (await response.json()) as unknown,
    };
  };
}

async function jobRow(api: Handles, jobId: string) {
  return api.control.db
    .selectFrom("jobs")
    .select(["state", "progress", "result_summary", "error_code"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
}

test("internal job routes authenticate the capability, bind it to the machine and enforce the lease", async () => {
  const api = await startApi();
  try {
    const { jobId, window } = await enqueue(api, 0, 1);
    const machineId = await assigned(api, jobId);
    const call = worker(api, jobId, machineId);
    expect(await call("claim", {}, "machine.1.bad")).toEqual({
      status: 401,
      body: { kind: "unauthorized" },
    });
    const forged = createCapability("f".repeat(32), api.clock).mint({
      jobId,
      machineId,
      expiresAt: api.clock.now() + 1000,
    });
    expect((await call("claim", {}, forged)).status).toBe(401);
    expect(await call("claim", { extra: 1 })).toEqual({
      status: 400,
      body: { kind: "invalid_request" },
    });
    const elsewhere = worker(api, jobId, "another-machine");
    expect(await elsewhere("claim", {})).toEqual({
      status: 409,
      body: { kind: "not_claimable" },
    });
    expect(await call("claim", {})).toEqual({
      status: 200,
      body: {
        kind: "claimed",
        job: {
          id: jobId,
          kind: "window",
          tenantId: api.users[0]!.userId,
          attempt: 1,
        },
        leaseGeneration: 1,
        leaseMs: LEASE_MS,
        deviceConnectTimeoutMs: 60_000,
        window,
        // The claim moved the chat's fence in the owner's tenant DB.
        fenceGeneration: 1,
      },
    });
    expect(await call("claim", {})).toEqual({
      status: 409,
      body: { kind: "not_claimable" },
    });
    expect(await call("heartbeat", { leaseGeneration: 1 })).toEqual({
      status: 200,
      body: { kind: "ok" },
    });
    expect(await call("heartbeat", { leaseGeneration: 2 })).toEqual({
      status: 409,
      body: { kind: "lost" },
    });
    expect(await elsewhere("heartbeat", { leaseGeneration: 1 })).toEqual({
      status: 409,
      body: { kind: "lost" },
    });
    expect(
      await call("checkpoint", {
        leaseGeneration: 1,
        progress: { processedCount: 2 },
      }),
    ).toEqual({ status: 200, body: { kind: "ok" } });
    expect(JSON.parse((await jobRow(api, jobId)).progress)).toEqual({
      processedCount: 2,
    });
    expect(
      (
        await call("checkpoint", {
          leaseGeneration: 1,
          progress: { text: "x" },
        })
      ).status,
    ).toBe(400);
    expect(
      await call("complete", {
        leaseGeneration: 1,
        resultSummary: { processedCount: 3 },
      }),
    ).toEqual({ status: 200, body: { kind: "ok" } });
    expect(await jobRow(api, jobId)).toMatchObject({
      state: "succeeded",
      result_summary: '{"processedCount":3}',
    });
    expect(await call("heartbeat", { leaseGeneration: 1 })).toEqual({
      status: 409,
      body: { kind: "lost" },
    });
    expect(
      await call("fail", {
        leaseGeneration: 1,
        retryable: true,
        errorCode: "worker_error",
        usage: [],
      }),
    ).toEqual({ status: 409, body: { kind: "lost" } });
    const session = await api.session();
    await registerDevice(session, "routes-finished-phone");
    expect(await requestTicket(session, jobId)).toMatchObject({
      status: 409,
      result: { kind: "job_finished" },
    });
    const failing = await enqueue(api, 0, 20);
    const failCall = worker(
      api,
      failing.jobId,
      await assigned(api, failing.jobId),
    );
    expect((await failCall("claim", {})).status).toBe(200);
    expect(
      await failCall("fail", {
        leaseGeneration: 1,
        retryable: false,
        errorCode: "device_absent",
        usage: [],
      }),
    ).toEqual({ status: 200, body: { kind: "ok" } });
    expect(await jobRow(api, failing.jobId)).toMatchObject({
      state: "failed_final",
      error_code: "device_absent",
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a stream ticket redeems once, for its own job and machine, before it expires", async () => {
  const api = await startApi();
  try {
    const session = await api.session();
    const deviceId = await registerDevice(session, "routes-redeem-phone");
    const { jobId, chat } = await enqueue(api, 0, 1);
    // The job was enqueued at lock generation 1: the device's first lock on its chat.
    const chatKey = await seedStreamChat(api.control, api.tenantId, chat, {
      groupId: api.groupId,
      assignedAt: api.clock.now(),
    });
    expect(await holdUploadLock(session, chatKey)).toBe(1);
    const machineId = await assigned(api, jobId);
    const call = worker(api, jobId, machineId);
    const elsewhere = worker(api, jobId, "another-machine");
    const ticket = async () => {
      const issued = await requestTicket(session, jobId);
      if (issued.result.kind !== "issued")
        throw new Error(`Expected a ticket: ${JSON.stringify(issued)}`);
      return issued.result.ticket;
    };
    const first = await ticket();
    expect(await elsewhere("redeem-stream-ticket", { ticket: first })).toEqual({
      status: 403,
      body: { kind: "invalid_ticket" },
    });
    expect(await call("redeem-stream-ticket", { ticket: first })).toEqual({
      status: 200,
      body: { kind: "redeemed", deviceId },
    });
    expect(await call("redeem-stream-ticket", { ticket: first })).toEqual({
      status: 403,
      body: { kind: "invalid_ticket" },
    });
    const other = await enqueue(api, 0, 20);
    const otherCall = worker(
      api,
      other.jobId,
      await assigned(api, other.jobId),
    );
    const second = await ticket();
    expect(await otherCall("redeem-stream-ticket", { ticket: second })).toEqual(
      { status: 403, body: { kind: "invalid_ticket" } },
    );
    expect(
      await call("redeem-stream-ticket", { ticket: "x".repeat(43) }),
    ).toEqual({ status: 403, body: { kind: "invalid_ticket" } });
    expect(
      (await call("redeem-stream-ticket", { ticket: "short" })).status,
    ).toBe(400);
    // The ticket expires; the upload lock (also thirty seconds) is renewed halfway.
    api.clock.advance(15_000);
    expect(
      (
        await session(
          `/v2/chats/${chatKey}/upload-lock`,
          { generation: 1 },
          "PUT",
        )
      ).status,
    ).toBe(200);
    api.clock.advance(15_000);
    expect(await call("redeem-stream-ticket", { ticket: second })).toEqual({
      status: 403,
      body: { kind: "invalid_ticket" },
    });
    // Issuing purges expired tickets, so the table holds only live ones and spent ones not yet expired.
    await ticket();
    expect(
      await api.control.db
        .selectFrom("stream_tickets")
        .select("expires_at")
        .execute(),
    ).toEqual([{ expires_at: api.clock.now() + 30_000 }]);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a fencing claim whose tenant DB cannot be used answers 503, and the reaper ends its lease", async () => {
  const api = await startApi();
  try {
    const chat = { ...SYNTHETIC_CHAT, conversationId: "routes-no-tenant" };
    const window = windowDescriptor(syntheticEvents(3, 1, chat), 1, chat);
    const enqueued = await api.jobs.enqueue(
      {
        kind: "window",
        idempotencyKey: "routes-no-tenant",
        priority: 0,
        // No tenant DB was ever provisioned for this owner.
        payload: {
          tenantId: "tenant-without-db",
          ...window,
          uploadLockGeneration: 1,
        },
      },
      new AbortController().signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
    const call = worker(
      api,
      enqueued.jobId,
      await assigned(api, enqueued.jobId),
    );
    expect(await call("claim", {})).toEqual({
      status: 503,
      body: { kind: "tenant_unavailable" },
    });
    expect(await jobRow(api, enqueued.jobId)).toMatchObject({
      state: "leased",
    });
    api.clock.advance(LEASE_MS + 1);
    await api.until(
      async () => (await jobRow(api, enqueued.jobId)).state !== "leased",
    );
    // The reaper ends the lapsed lease; this harness allows one attempt, so it is final here.
    expect(await jobRow(api, enqueued.jobId)).toMatchObject({
      state: "failed_final",
      error_code: "lease_expired",
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

/** The job's queue state and the tenant's recorded schema. */
async function waiting(api: Handles, jobId: string, tenantId: string) {
  return {
    job: await api.control.db
      .selectFrom("jobs")
      .select(["state", "attempt", "run_after"])
      .where("id", "=", jobId)
      .executeTakeFirstOrThrow(),
    migrations: await api.control.db
      .selectFrom("jobs")
      .select("idempotency_key")
      .where("kind", "=", "migrate_tenant")
      .where("tenant_id", "=", tenantId)
      .execute(),
  };
}

test("a fencing claim on a tenant behind the write schema answers 503 schema_migrating, requeues the job unspent and queues the migration; then it is claimed", async () => {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 60_000,
    schemaRange: { oldestSchema: 1, readerVersion: LATEST_TENANT_SCHEMA },
  });
  try {
    const tenantId = "tenant-at-version-1";
    await migrateFileTenants(api.tenantsRoot, [tenantId], 1);
    // Not `ready`, so the fleet's own sweep leaves it: only the claim asks for its migration here.
    await api.control.run(
      api.control.db.insertInto("tenants").values({
        user_id: tenantId,
        db_name: tenantId,
        db_host: null,
        schema_version: 1,
        state: "pending",
      }),
    );
    const chat = { ...SYNTHETIC_CHAT, conversationId: "routes-version-1" };
    const window = windowDescriptor(syntheticEvents(3, 1, chat), 1, chat);
    const enqueued = await api.jobs.enqueue(
      {
        kind: "window",
        idempotencyKey: "routes-version-1",
        priority: 0,
        payload: { tenantId, ...window, uploadLockGeneration: 1 },
      },
      new AbortController().signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
    const first = await assigned(api, enqueued.jobId);
    expect(await worker(api, enqueued.jobId, first)("claim", {})).toEqual({
      status: 503,
      body: { kind: "schema_migrating" },
    });
    expect(await waiting(api, enqueued.jobId, tenantId)).toEqual({
      job: { state: "queued", attempt: 0, run_after: api.clock.now() + 5_000 },
      migrations: [
        {
          idempotency_key: `migrate_tenant:${tenantId}:${LATEST_TENANT_SCHEMA}`,
        },
      ],
    });
    // The API's control runner runs the fleet migrator's job for the tenant.
    await api.until(async () => {
      const tenant = await api.control.db
        .selectFrom("tenants")
        .select("schema_version")
        .where("user_id", "=", tenantId)
        .executeTakeFirstOrThrow();
      return tenant.schema_version === LATEST_TENANT_SCHEMA;
    });
    api.clock.advance(5_000);
    let second = "";
    await api.until(async () => {
      const row = await api.control.db
        .selectFrom("worker_machines")
        .select("machine_id")
        .where("job_id", "=", enqueued.jobId)
        .where("state", "=", "assigned")
        .executeTakeFirst();
      second = row?.machine_id ?? "";
      return row !== undefined;
    });
    const claimed = await worker(api, enqueued.jobId, second)("claim", {});
    expect(claimed).toMatchObject({
      status: 200,
      body: { kind: "claimed", job: { attempt: 1 }, fenceGeneration: 1 },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a commit may carry a window's results up to 4 MiB; other worker calls keep the standard bound", async () => {
  const api = await startApi();
  try {
    const { jobId } = await enqueue(api, 0, 30);
    const call = worker(api, jobId, await assigned(api, jobId));
    const body = (bytes: number) => ({
      leaseGeneration: 1,
      padding: "x".repeat(bytes),
    });
    // Past the 1 MiB standard bound, the commit reaches its schema (and is refused there).
    expect(await call("commit", body(2 * 1024 * 1024))).toEqual({
      status: 400,
      body: { kind: "invalid_request" },
    });
    expect(await call("checkpoint", body(2 * 1024 * 1024))).toEqual({
      status: 413,
      body: { kind: "body_too_large" },
    });
    expect(await call("commit", body(5 * 1024 * 1024))).toEqual({
      status: 413,
      body: { kind: "body_too_large" },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);
