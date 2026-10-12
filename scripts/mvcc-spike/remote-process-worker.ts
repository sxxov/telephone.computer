import assert from "node:assert/strict";
import { type } from "arktype";
import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import { createUploadLockQueries } from "@server/common/control-db/queries/upload-locks";
import type { Job } from "@server/common/control-db/queries/jobs";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "../../tests/support/clock";
import {
  createSeededJobRandom,
  makeJobRegistry,
} from "../../tests/support/job-fixture";
import { openServerlessControlDb } from "./serverless-client";
import { openLibsqlRemoteControlDb } from "./libsql-remote-client";
import { measureControlWrites } from "./write-metrics";
import {
  RemoteCommand,
  type RemoteEvent,
  type RemoteLease,
  type RemoteOperation,
  type RemoteResult,
} from "./remote-process-runner";
import {
  MVCC_CLOCK_START_MS,
  MVCC_SEED,
  MVCC_JOB_LIMITS,
  MVCC_USAGE_MODEL,
  MVCC_COMPAT_BATCHES_PER_WRITER,
  MVCC_CLAIMS_PER_WRITER,
  MVCC_CONTROL_JOB_KIND,
  MVCC_COMPAT_LEASE_MS,
  MVCC_UPLOAD_RACE_TTL_MS,
  MVCC_REMOTE_STAGE_TIMEOUT_MS,
  MVCC_ERROR_CAUSE_DEPTH,
  MVCC_CLAIM_LEASE_MS,
} from "./limits";

function leaseMetadata(job: r<Job>): RemoteLease {
  assert(job.lease_owner !== null && job.lease_expires_at !== null);
  return {
    id: job.id,
    owner: job.lease_owner,
    generation: job.lease_generation,
    attempt: job.attempt,
    expiresAt: job.lease_expires_at,
    tenantId: job.tenant_id,
  };
}

function usageEffect(control: ControlDb, lease: r<RemoteLease>, now: number) {
  return control.db
    .insertInto("usage_ledger")
    .values({
      job_id: lease.id,
      attempt: lease.attempt,
      task: "extract_window",
      group_id: null,
      tenant_id: lease.tenantId,
      model: MVCC_USAGE_MODEL,
      input_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: 0,
      cached_tokens: 0,
      cost_micros: 0,
      usage_known: 1,
      reserved_cost_micros: 0,
      created_at: now,
    })
    .compile();
}

async function send(event: r<RemoteEvent>) {
  const channel = process.send;
  if (channel === undefined) throw new Error("Hosted worker requires IPC");
  await new Promise<void>(
    (resolve: r<() => void>, reject: r<(error: unknown) => void>) => {
      channel.call(process, event, (error: r<Error> | null) => {
        if (error === null) resolve();
        else reject(error);
      });
    },
  );
}

class HostedWorker {
  readonly #clock = createManualClock(MVCC_CLOCK_START_MS);
  readonly #logger = createLogger({
    service: "mvcc-worker",
    strict: true,
    sink: () => {},
  });
  readonly #counters = { attempts: 0, conflicts: 0, backoffMs: 0 };
  readonly #signal = AbortSignal.timeout(MVCC_REMOTE_STAGE_TIMEOUT_MS);
  #control: ControlDb | undefined;
  #jobs: ReturnType<typeof createJobLifecycle> | undefined;
  #secret = "";

  async initialize(input: r<Extract<RemoteCommand, { kind: "init" }>>) {
    this.#secret = input.authToken;
    this.#clock.set(input.now);
    const raw =
      input.engine === "libsql_remote"
        ? await openLibsqlRemoteControlDb({
            url: input.url,
            authToken: input.authToken,
            queryTimeoutMs: input.queryTimeoutMs,
            logger: this.#logger,
          })
        : await openServerlessControlDb(
            {
              url: input.url,
              authToken: input.authToken,
              queryTimeoutMs: input.queryTimeoutMs,
              transactionMode: "concurrent",
              logger: this.#logger,
            },
            this.#clock,
          );
    this.#control = measureControlWrites(
      raw,
      this.#counters,
      MVCC_SEED + input.writer,
    );
    this.#jobs = createJobLifecycle(
      this.#control,
      makeJobRegistry(),
      {
        limits: MVCC_JOB_LIMITS,
        random: createSeededJobRandom(MVCC_SEED + input.writer),
      },
      this.#clock,
      this.#logger,
    );
    await send({ event: "ready", id: input.id, pid: process.pid });
  }

  failures(error: unknown) {
    const result: { errorClass: string; code: string | number | null }[] = [];
    let current = error;
    for (let depth = 0; depth < MVCC_ERROR_CAUSE_DEPTH; depth++) {
      const name = current instanceof Error ? current.name : typeof current;
      const raw =
        typeof current === "object" && current !== null && "code" in current
          ? current.code
          : null;
      const safe = (value: string) =>
        /^[A-Za-z0-9_:-]{1,128}$/.test(value) &&
        (this.#secret === "" || !value.includes(this.#secret));
      result.push({
        errorClass: safe(name) ? name : "Error",
        code:
          typeof raw === "number"
            ? raw
            : typeof raw === "string" && safe(raw)
              ? raw
              : null,
      });
      current = current instanceof Error ? current.cause : undefined;
      if (current === undefined) break;
    }
    return result;
  }

  async batch(
    control: ControlDb,
    operation: r<Extract<RemoteOperation, { kind: "batch" }>>,
  ) {
    for (let index = 0; index < MVCC_COMPAT_BATCHES_PER_WRITER; index++)
      await control.withWriteRetry(
        () =>
          control.batch([
            index % 2 === 0
              ? control.db
                  .updateTable("groups")
                  .set({ access_epoch: sql`access_epoch + 1` })
                  .where("id", "=", operation.groupId)
              : control.db.insertInto("pilot_grants").values({
                  id: `process-${operation.writer}-${index}`,
                  tenant_id: operation.tenantId,
                  issued_at: index,
                  consumed_group_id: null,
                }),
          ]),
        this.#signal,
      );
    return { kind: "batch" as const, writes: MVCC_COMPAT_BATCHES_PER_WRITER };
  }

  async benchmark(
    jobs: r<ReturnType<typeof createJobLifecycle>>,
    writer: number,
  ) {
    const leases: RemoteLease[] = [];
    for (let index = 0; index < MVCC_CLAIMS_PER_WRITER; index++) {
      const job = await jobs.claim(
        {
          kinds: [MVCC_CONTROL_JOB_KIND],
          owner: `process-benchmark-${writer}`,
          leaseMs: MVCC_CLAIM_LEASE_MS,
        },
        this.#signal,
      );
      assert(job !== null);
      leases.push(leaseMetadata(job));
    }
    return { kind: "benchmark" as const, leases };
  }

  async drain(
    control: ControlDb,
    jobs: r<ReturnType<typeof createJobLifecycle>>,
    writer: number,
  ) {
    const leases: RemoteLease[] = [];
    let maxLeased = 0;
    while (true) {
      const job = await jobs.claim(
        {
          kinds: ["migrate_tenant"],
          owner: `process-drain-${writer}`,
          leaseMs: MVCC_COMPAT_LEASE_MS,
        },
        this.#signal,
      );
      if (job === null) break;
      const lease = leaseMetadata(job);
      const active = await control.db
        .selectFrom("jobs")
        .select((builder) => builder.fn.countAll<number>().as("count"))
        .where("kind", "=", "migrate_tenant")
        .where("state", "=", "leased")
        .executeTakeFirstOrThrow();
      assert(active.count <= MVCC_JOB_LIMITS.migrationConcurrency);
      maxLeased = Math.max(maxLeased, active.count);
      const result = await jobs.complete(
        {
          jobId: lease.id,
          owner: lease.owner,
          leaseGeneration: lease.generation,
          resultSummary: {},
          effects: [usageEffect(control, lease, this.#clock.now())],
        },
        this.#signal,
      );
      assert.deepEqual(result, { kind: "ok" });
      leases.push(lease);
    }
    return { kind: "drain" as const, leases, maxLeased };
  }

  lock(
    control: ControlDb,
    operation: r<Extract<RemoteOperation, { kind: "lock" }>>,
  ) {
    const locks = createUploadLockQueries(control, this.#clock, {
      ttlMs: MVCC_UPLOAD_RACE_TTL_MS,
    });
    if (operation.method === "acquire")
      return locks.acquire(
        operation.userId,
        operation.sessionId,
        operation.deviceId,
        operation.chatKey,
        this.#signal,
      );
    assert(operation.generation !== undefined);
    return operation.method === "renew"
      ? locks.renew(
          operation.userId,
          operation.sessionId,
          operation.deviceId,
          operation.chatKey,
          operation.generation,
          this.#signal,
        )
      : locks.release(
          operation.userId,
          operation.sessionId,
          operation.deviceId,
          operation.chatKey,
          operation.generation,
          this.#signal,
        );
  }

  async perform(operation: r<RemoteOperation>): Promise<RemoteResult> {
    const control = this.#control;
    const jobs = this.#jobs;
    if (control === undefined || jobs === undefined)
      throw new Error("Hosted worker is not initialized");
    switch (operation.kind) {
      case "batch":
        return this.batch(control, operation);
      case "register":
        return createDeviceQueries(control, this.#clock).register(
          operation.userId,
          operation.sessionId,
          { installationId: operation.installationId },
          this.#signal,
        );
      case "benchmark":
        return this.benchmark(jobs, operation.writer);
      case "drain":
        return this.drain(control, jobs, operation.writer);
      case "claim": {
        const job = await jobs.claim(
          {
            kinds: [
              operation.migration ? "migrate_tenant" : MVCC_CONTROL_JOB_KIND,
            ],
            owner: operation.owner,
            leaseMs: MVCC_COMPAT_LEASE_MS,
          },
          this.#signal,
        );
        return {
          kind: "claim",
          lease: job === null ? null : leaseMetadata(job),
        };
      }
      case "complete": {
        const effects: CompiledQuery<unknown>[] = [
          control.db
            .updateTable("groups")
            .set({ access_epoch: sql`access_epoch + 1` })
            .where("id", "=", operation.groupId)
            .compile(),
        ];
        if (operation.usage)
          effects.push(
            usageEffect(control, operation.lease, this.#clock.now()),
          );
        const result = await jobs.complete(
          {
            jobId: operation.lease.id,
            owner: operation.lease.owner,
            leaseGeneration: operation.lease.generation,
            resultSummary: {},
            effects,
          },
          this.#signal,
        );
        return { kind: "complete", outcome: result.kind };
      }
      case "lock":
        return this.lock(control, operation);
    }
  }

  async handle(message: unknown) {
    const command = RemoteCommand(message);
    if (command instanceof type.errors)
      throw new Error("Invalid hosted client command");
    try {
      if (command.kind === "init") {
        await this.initialize(command);
        return;
      }
      if (command.kind === "shutdown") {
        await this.#control?.close();
        await send({ event: "closed", id: command.id });
        process.exit(0);
      }
      this.#clock.set(command.now);
      this.#counters.attempts = 0;
      this.#counters.conflicts = 0;
      this.#counters.backoffMs = 0;
      const started = performance.now();
      const result = await this.perform(command.operation);
      await send({
        event: "reply",
        id: command.id,
        result,
        durationMs: performance.now() - started,
        attempts: this.#counters.attempts,
        conflicts: this.#counters.conflicts,
        requestedBackoffMs: this.#counters.backoffMs,
      });
    } catch (error) {
      await send({
        event: "failure",
        id: command.id,
        failures: this.failures(error),
      });
    }
  }
}

const worker = new HostedWorker();
process.on("message", (message: unknown) => {
  void worker.handle(message).catch((error: unknown) => {
    // IPC failure cannot be sent through the broken channel; only allowlisted metadata reaches stderr.
    process.stderr.write(
      JSON.stringify({
        event: "worker_ipc_failed",
        failures: worker.failures(error),
      }),
    );
    process.exit(1);
  });
});
