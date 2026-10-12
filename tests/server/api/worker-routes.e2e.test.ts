import { createCapability } from "@server/common/jobs/capability";
import { expect, test } from "bun:test";
import { createFakeMachines } from "../../support/machine-manager-fixture";
import { CAPABILITY_SECRET } from "../../support/machine-manager-fixture";
import type { ControlDb } from "@server/common/control-db/client";
import { startWorkerApi, type WorkerApi } from "../../support/worker-api";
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
}>;

function startApi() {
  return startWorkerApi({
    machines: () => createFakeMachines().api,
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 60_000,
  });
}

async function enqueue(
  api: Handles,
  tenant: number,
  seq: number,
  runAfter?: number,
) {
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
      ...(runAfter === undefined ? {} : { runAfter }),
    },
    new AbortController().signal,
  );
  if (result.kind !== "enqueued") throw new Error("Job not enqueued");
  return { jobId: result.jobId, window };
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

test("stream tickets go only to a registered device of the job's tenant, once the job has a machine", async () => {
  const api = await startApi();
  try {
    const session = await api.session();
    const later = await enqueue(api, 0, 1, api.clock.now() + 60_000);
    expect(await requestTicket(session, later.jobId)).toMatchObject({
      status: 409,
      result: { kind: "device_registration_required" },
    });
    await registerDevice(session, "routes-owner-phone");
    expect(await requestTicket(session, "missing-job")).toMatchObject({
      status: 404,
      result: { kind: "unknown_job" },
    });
    const other = await api.session(2);
    await registerDevice(other, "routes-other-phone");
    expect(await requestTicket(other, later.jobId)).toMatchObject({
      status: 404,
      result: { kind: "unknown_job" },
    });
    // Queued without a machine: the device retries behind Retry-After.
    expect(await requestTicket(session, later.jobId)).toEqual({
      status: 503,
      retryAfter: "1",
      result: { kind: "worker_pending" },
    });
    const ready = await enqueue(api, 0, 10);
    const machineId = await assigned(api, ready.jobId);
    const issued = await requestTicket(session, ready.jobId);
    expect(issued).toMatchObject({
      status: 201,
      result: { kind: "issued", expiresAt: api.clock.now() + 30_000 },
    });
    const rows = await api.control.db
      .selectFrom("stream_tickets")
      .selectAll()
      .execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      job_id: ready.jobId,
      machine_id: machineId,
      used_at: null,
    });
    // Only the ticket's digest is stored.
    if (issued.result.kind !== "issued") throw new Error("Expected a ticket");
    expect(JSON.stringify(rows)).not.toContain(issued.result.ticket);
    expect(await requestTicket(other, ready.jobId)).toMatchObject({
      status: 404,
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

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
    const { jobId } = await enqueue(api, 0, 1);
    const machineId = await assigned(api, jobId);
    const call = worker(api, jobId, machineId);
    const elsewhere = worker(api, jobId, "another-machine");
    const ticket = async () => {
      const issued = await requestTicket(session, jobId);
      if (issued.result.kind !== "issued") throw new Error("Expected a ticket");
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
    api.clock.advance(30_000);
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
