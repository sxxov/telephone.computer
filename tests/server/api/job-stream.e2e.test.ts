import { LLM_SPEND_LIMIT_RETRY_MS } from "@server/api/limits";
import { ticketDigest } from "@server/common/control-db/queries/job-streams";
import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import {
  assignedMachine,
  enqueuedJob,
  holdUploadLock,
  workerCall,
} from "../../support/window-streams";
import {
  REPLAY_APP,
  fakeMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
  requestTicket,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";

/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
type Handles = Readonly<{
  control: ControlDb;
  jobs: WorkerApi["jobs"];
  session: WorkerApi["session"];
  tenantId: string;
  clock: Readonly<WorkerApi["clock"]>;
}>;

type Phone = Readonly<{
  session: Awaited<ReturnType<WorkerApi["session"]>>;
  deviceId: string;
}>;

// Leases and machine starts never lapse unless a test moves the clock this far.
const LEASE_MS = 3_600_000;
const UPLOAD_LOCK_TTL_MS = 30_000;
const STREAM_TICKET_TTL_MS = 30_000;

function startApi(maxMachines?: number) {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 60_000,
    ...(maxMachines === undefined ? {} : { maxMachines }),
  });
}

async function phone(api: Handles, name: string, user = 0) {
  const session = await api.session(user);
  const deviceId = await registerDevice(session, name);
  return { session, deviceId };
}

/** The holder's window job on the synthetic chat, enqueued through the route. */
async function windowJob(holder: Phone, seq = 1) {
  return enqueuedJob(
    holder.session,
    windowDescriptor(syntheticEvents(3, seq), seq),
  );
}

/** A `suggest` or `refine` job, as P3-06 and P3-07 will enqueue them. */
async function requestedJob(
  api: Handles,
  kind: "suggest" | "refine",
  deviceId: string,
  runAfter?: number,
) {
  const targetKey = chatKeyOf({ ...SYNTHETIC_CHAT, conversationId: deviceId });
  const result = await api.jobs.enqueue(
    {
      kind,
      tenantId: api.tenantId,
      idempotencyKey: `${kind}-${deviceId}-${runAfter ?? 0}`,
      priority: 0,
      payload:
        kind === "suggest"
          ? {
              tenantId: api.tenantId,
              chatKey: chatKeyOf(SYNTHETIC_CHAT),
              groupId: "device-group-owner",
              targetKey,
              sourceMessageId: "message-1",
              accessEpoch: 0,
              requestingDeviceId: deviceId,
            }
          : {
              tenantId: api.tenantId,
              chatKey: chatKeyOf(SYNTHETIC_CHAT),
              groupId: "device-group-owner",
              targetKey,
              sourceMessageId: "message-1",
              draftRevision: 1,
              requestingDeviceId: deviceId,
            },
      ...(runAfter === undefined ? {} : { runAfter }),
    },
    new AbortController().signal,
  );
  if (result.kind !== "enqueued") throw new Error("Job not enqueued");
  return result.jobId;
}

async function ticketOf(session: Phone["session"], jobId: string) {
  const issued = await requestTicket(session, jobId);
  if (issued.result.kind !== "issued")
    throw new Error(`Expected a ticket: ${JSON.stringify(issued)}`);
  return issued.result.ticket;
}

test("a ticket goes only to a device of the job's tenant that may stream the job", async () => {
  const api = await startApi();
  try {
    const holder = await phone(api, "ticket-holder");
    const sibling = await phone(api, "ticket-sibling");
    const stranger = await phone(api, "ticket-stranger", 2);
    await holdUploadLock(holder.session, chatKeyOf(SYNTHETIC_CHAT));
    const jobId = await windowJob(holder);
    await assignedMachine(api, jobId);
    const issued = await ticketOf(holder.session, jobId);
    // Only the ticket's digest is stored.
    const stored = await api.control.db
      .selectFrom("stream_tickets")
      .selectAll()
      .execute();
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(issued);
    const unregistered = await api.session();
    expect(await requestTicket(unregistered, jobId)).toMatchObject({
      status: 409,
      result: { kind: "device_registration_required" },
    });
    expect(await requestTicket(stranger.session, jobId)).toMatchObject({
      status: 404,
      result: { kind: "unknown_job" },
    });
    expect(await requestTicket(holder.session, "missing-job")).toMatchObject({
      status: 404,
      result: { kind: "unknown_job" },
    });
    // The tenant's other device does not hold the chat's upload lock.
    expect(await requestTicket(sibling.session, jobId)).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    // Once the lock lapses, neither its old holder nor its next holder (a newer generation) streams this job.
    api.clock.advance(UPLOAD_LOCK_TTL_MS);
    expect(await requestTicket(holder.session, jobId)).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    expect(
      await holdUploadLock(sibling.session, chatKeyOf(SYNTHETIC_CHAT)),
    ).toBe(2);
    expect(await requestTicket(sibling.session, jobId)).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    // A suggest or refine job is streamed only by the device that asked for it.
    for (const kind of ["suggest", "refine"] as const) {
      const requested = await requestedJob(api, kind, sibling.deviceId);
      await assignedMachine(api, requested);
      expect((await requestTicket(sibling.session, requested)).status).toBe(
        201,
      );
      expect(await requestTicket(holder.session, requested)).toMatchObject({
        status: 403,
        result: { kind: "not_requesting_device" },
      });
    }
    // A finished job takes no stream.
    const finishing = await requestedJob(api, "suggest", holder.deviceId);
    const call = workerCall(
      api,
      finishing,
      await assignedMachine(api, finishing),
    );
    expect((await call("claim", {})).status).toBe(200);
    expect(
      (await call("complete", { leaseGeneration: 1, resultSummary: {} }))
        .status,
    ).toBe(200);
    expect(await requestTicket(holder.session, finishing)).toMatchObject({
      status: 409,
      result: { kind: "job_finished" },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a job without a machine answers queued with its position, and later positions wait longer", async () => {
  const api = await startApi(1);
  try {
    const device = await phone(api, "queue-phone");
    // The one machine stays busy, and these jobs are not due for an hour, so none gets a machine.
    const busy = await requestedJob(api, "refine", device.deviceId);
    await assignedMachine(api, busy);
    const later = api.clock.now() + 3_600_000;
    const queued = [];
    for (let index = 0; index < 3; index++)
      queued.push(
        await requestedJob(api, "suggest", device.deviceId, later + index),
      );
    const answers = [];
    for (const jobId of queued)
      answers.push(await requestTicket(device.session, jobId));
    expect(answers).toEqual([
      { status: 503, retryAfter: "1", result: { kind: "queued", position: 1 } },
      { status: 503, retryAfter: "6", result: { kind: "queued", position: 2 } },
      {
        status: 503,
        retryAfter: "11",
        result: { kind: "queued", position: 3 },
      },
    ]);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a job OpenAI's spend limit put back answers llm_budget_reached from its own row until it runs again, then queued, and new work is still accepted", async () => {
  const api = await startApi(1);
  try {
    const device = await phone(api, "limit-phone");
    await holdUploadLock(device.session, chatKeyOf(SYNTHETIC_CHAT));
    const jobId = await requestedJob(api, "suggest", device.deviceId);
    const machineId = await assignedMachine(api, jobId);
    const call = workerCall(api, jobId, machineId);
    expect((await call("claim", {})).status).toBe(200);
    // With its machine the job is streamed as ever.
    expect((await requestTicket(device.session, jobId)).result.kind).toBe(
      "issued",
    );

    // OpenAI refused the worker's first call: the job is put back, and its machine is freed.
    const reportedAt = api.clock.now();
    expect(
      await call("fail", {
        leaseGeneration: 1,
        retryable: true,
        errorCode: "spend_limited",
        usage: [],
      }),
    ).toEqual({ status: 200, body: { kind: "ok" } });
    await api.until(async () => {
      const held = await api.control.db
        .selectFrom("worker_machines")
        .select("machine_id")
        .where("job_id", "=", jobId)
        .where("state", "in", ["assigned", "running"])
        .execute();
      return held.length === 0;
    });
    const runsAt = reportedAt + LLM_SPEND_LIMIT_RETRY_MS;
    const waiting = {
      status: 503,
      retryAfter: String(LLM_SPEND_LIMIT_RETRY_MS / 1000),
      result: {
        kind: "llm_budget_reached" as const,
        resetsAt: new Date(runsAt).toISOString(),
      },
    };
    // The device is told when the job runs again, not its place in the queue, so it counts no try however often
    // the limit refuses it. The answer comes from the job row alone.
    expect(await requestTicket(device.session, jobId)).toEqual(waiting);
    api.clock.advance(LLM_SPEND_LIMIT_RETRY_MS - 400);
    expect(await requestTicket(device.session, jobId)).toEqual({
      ...waiting,
      retryAfter: "1",
    });

    // A job that was never refused, waiting for its place, is told its place as before.
    const other = await requestedJob(
      api,
      "refine",
      device.deviceId,
      api.clock.now() + 3_600_000,
    );
    expect((await requestTicket(device.session, other)).result.kind).toBe(
      "queued",
    );
    // No hold on new work: the window route accepts while the limit stands.
    expect(await windowJob(device)).toBeString();

    // The job runs again: it is queued for a machine like any other.
    api.clock.advance(400);
    expect(await requestTicket(device.session, jobId)).toMatchObject({
      status: 503,
      result: { kind: "queued" },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("the stream route replays a running job's stream to its machine and tells a waiting device when to ask again", async () => {
  const api = await startApi();
  try {
    const holder = await phone(api, "route-holder");
    await holdUploadLock(holder.session, chatKeyOf(SYNTHETIC_CHAT));
    const jobId = await windowJob(holder);
    const machineId = await assignedMachine(api, jobId);
    const ticket = await ticketOf(holder.session, jobId);
    const bearer = { authorization: `Bearer ${ticket}` };
    // The machine is booting: its worker has not claimed the job.
    expect(await api.stream(jobId, bearer)).toEqual({
      status: 503,
      retryAfter: "1",
      replay: null,
      body: { kind: "worker_starting" },
    });
    const call = workerCall(api, jobId, machineId);
    expect((await call("claim", {})).status).toBe(200);
    expect(await api.stream(jobId, bearer)).toEqual({
      status: 204,
      retryAfter: null,
      replay: `app=${REPLAY_APP};instance=${machineId}`,
      body: null,
    });
    const routed = api.lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.event === "stream.routed");
    expect(routed).toEqual([
      expect.objectContaining({
        jobId,
        deviceId: holder.deviceId,
        machineId,
      }),
    ]);
    // Only a bare upgrade with the ticket is routed: no cookie, no query, a real upgrade.
    for (const headers of [
      { ...bearer, cookie: "session=synthetic" },
      { ...bearer, upgrade: "h2c" },
      { authorization: "Bearer short" },
      {},
    ])
      expect(await api.stream(jobId, headers)).toMatchObject({
        status: 400,
        body: { kind: "invalid_request" },
      });
    expect(await api.stream(jobId, bearer, `?ticket=${ticket}`)).toMatchObject({
      status: 400,
      body: { kind: "invalid_request" },
    });
    // A spent ticket, and a ticket for another job, are invalid.
    expect(await call("redeem-stream-ticket", { ticket })).toMatchObject({
      status: 200,
    });
    expect(await api.stream(jobId, bearer)).toMatchObject({
      status: 403,
      body: { kind: "invalid_ticket" },
    });
    const fresh = await ticketOf(holder.session, jobId);
    expect(
      await api.stream(await windowJob(holder, 4), {
        authorization: `Bearer ${fresh}`,
      }),
    ).toMatchObject({ status: 403, body: { kind: "invalid_ticket" } });
    // The lock lapses while the ticket is still valid: the stream is refused.
    api.clock.advance(UPLOAD_LOCK_TTL_MS - 1);
    const late = await ticketOf(holder.session, jobId);
    api.clock.advance(1);
    expect(
      await api.stream(jobId, { authorization: `Bearer ${late}` }),
    ).toMatchObject({ status: 409, body: { kind: "upload_lock_required" } });
    // An expired ticket is invalid.
    api.clock.advance(STREAM_TICKET_TTL_MS);
    expect(
      await api.stream(jobId, { authorization: `Bearer ${late}` }),
    ).toMatchObject({ status: 403, body: { kind: "invalid_ticket" } });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a ticket whose job lost its machine answers queued; one naming another machine, or for a finished job, does not route", async () => {
  const api = await startApi(1);
  try {
    const device = await phone(api, "lost-machine-phone");
    const busy = await requestedJob(api, "refine", device.deviceId);
    await assignedMachine(api, busy);
    // A job whose machine missed its start: back in the queue, behind nothing.
    const waiting = await requestedJob(
      api,
      "suggest",
      device.deviceId,
      api.clock.now() + 3_600_000,
    );
    const seeded = async (jobId: string, ticket: string, machineId: string) =>
      api.control.withWriteRetry(
        () =>
          api.control.run(
            api.control.db.insertInto("stream_tickets").values({
              ticket_digest: ticketDigest(ticket),
              job_id: jobId,
              device_id: device.deviceId,
              machine_id: machineId,
              expires_at: api.clock.now() + STREAM_TICKET_TTL_MS,
              used_at: null,
              created_at: api.clock.now(),
            }),
          ),
        new AbortController().signal,
      );
    const ticket = "q".repeat(43);
    await seeded(waiting, ticket, "retired-machine");
    expect(
      await api.stream(waiting, { authorization: `Bearer ${ticket}` }),
    ).toEqual({
      status: 503,
      retryAfter: "1",
      replay: null,
      body: { kind: "queued", position: 1 },
    });
    // The busy job's ticket names a machine it no longer has.
    const stale = "s".repeat(43);
    await seeded(busy, stale, "retired-machine");
    expect(
      await api.stream(busy, { authorization: `Bearer ${stale}` }),
    ).toMatchObject({ status: 403, body: { kind: "invalid_ticket" } });
    const call = workerCall(api, busy, await assignedMachine(api, busy));
    expect((await call("claim", {})).status).toBe(200);
    expect(
      (await call("complete", { leaseGeneration: 1, resultSummary: {} }))
        .status,
    ).toBe(200);
    expect(
      await api.stream(busy, { authorization: `Bearer ${stale}` }),
    ).toMatchObject({ status: 409, body: { kind: "job_finished" } });
  } finally {
    await api.cleanup();
  }
}, 30_000);
