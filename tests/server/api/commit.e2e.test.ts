import type { ControlDb } from "@server/common/control-db/client";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extractionKeyOf } from "../../support/commit-results";
import { runCommitScenario } from "../../support/commit-scenario";
import { checkCommitScenario } from "../../support/commit-scenario-checks";
import { holdUploadLock } from "../../support/window-streams";
import {
  localMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  connectDevice,
  machineEvents,
  registerDevice,
  requestTicket,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

const WORKER = fileURLToPath(
  new URL("../../support/commit-worker.ts", import.meta.url),
);
type Handles = Readonly<{
  control: ControlDb;
  until: WorkerApi["until"];
  machinesRoot: string;
}>;

/** The job's machine once it booted for it and the job is leased; its loopback port. */
async function workerPort(api: Handles, jobId: string) {
  let port: number | undefined;
  await api.until(async () => {
    const row = await api.control.db
      .selectFrom("worker_machines")
      .select("machine_id")
      .where("job_id", "=", jobId)
      .executeTakeFirst();
    const job = await api.control.db
      .selectFrom("jobs")
      .select("state")
      .where("id", "=", jobId)
      .executeTakeFirstOrThrow();
    port =
      machineEvents(api.machinesRoot)
        .filter(
          (event) =>
            event.machine_id === row?.machine_id && event.kind === "booted",
        )
        .at(-1)?.port ?? undefined;
    return port !== undefined && job.state === "leased";
  });
  return port!;
}

test("a streamed window's derived results are committed under the claim's fence and end the job", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER, { COMMIT_WINDOW: "device" }),
    workerLeaseMs: 3000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    const events = syntheticEvents(40);
    const window = windowDescriptor(events);
    const enqueued = await api.jobs.enqueue(
      {
        kind: "window",
        idempotencyKey: `window-${window.digest}`,
        priority: 0,
        payload: { tenantId: api.tenantId, ...window, uploadLockGeneration: 1 },
      },
      new AbortController().signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
    const port = await workerPort(api, enqueued.jobId);
    const session = await api.session();
    await registerDevice(session, "commit-phone");
    await holdUploadLock(session, chatKeyOf(SYNTHETIC_CHAT));
    const ticket = await requestTicket(session, enqueued.jobId);
    if (ticket.result.kind !== "issued") throw new Error("No stream ticket");
    const socket = connectDevice(
      `ws://127.0.0.1:${port}`,
      enqueued.jobId,
      ticket.result.ticket,
    );
    await socket.opened;
    expect(await socket.next()).toEqual({ kind: "ready" });
    socket.send(windowBegin(window));
    socket.send({ kind: "events", sourceMessageEvents: events });
    socket.send({ kind: "window_end" });
    expect(await socket.next()).toEqual({ kind: "ack", throughSeq: 40 });
    for (const step of ["validate", "extract", "embed", "commit"])
      expect(await socket.next()).toEqual({
        kind: "progress",
        step,
        count: 40,
      });
    expect(await socket.next()).toEqual({
      kind: "done",
      summary: { processedCount: 40 },
    });
    expect(await socket.closed).toBe(1000);
    // The worker exits 0 by itself; the harness is torn down only after that.
    await api.until(async () =>
      machineEvents(api.machinesRoot).some(
        (event) => event.kind === "stopped" && event.exit_code === 0,
      ),
    );
    expect(
      await api.control.db
        .selectFrom("jobs")
        .select(["state", "result_summary"])
        .where("id", "=", enqueued.jobId)
        .executeTakeFirstOrThrow(),
    ).toMatchObject({ state: "succeeded" });
    const tenant = new Database(
      join(api.machinesRoot, "..", "tenants", `${api.tenantId}.db`),
      { readonly: true },
    );
    try {
      expect(
        tenant.query("SELECT extraction_key FROM processing_receipts").all(),
      ).toEqual([{ extraction_key: extractionKeyOf(window) }]);
      expect(tenant.query("SELECT generation FROM write_fences").all()).toEqual(
        [{ generation: 1 }],
      );
      // The worker's embed step indexed every memory it committed, in the same batch.
      const memories = tenant
        .query(
          `SELECT memory.id, vector.model, vector.dims FROM memories AS memory
            LEFT JOIN memory_vectors AS vector ON vector.memory_id = memory.id`,
        )
        .all() as { id: string; model: string | null; dims: number | null }[];
      expect(memories.length).toBeGreaterThan(0);
      for (const memory of memories)
        expect(memory).toMatchObject({
          model: "text-embedding-3-small",
          dims: EMBEDDING_DIMS,
        });
      // One identity per streamed message: ids, revision and digests, never the text.
      const sources = tenant
        .query("SELECT * FROM source_messages ORDER BY source_message_id")
        .all() as Record<string, unknown>[];
      expect(sources).toHaveLength(40);
      expect(JSON.stringify(sources)).not.toContain("synthetic text");
    } finally {
      tenant.close();
    }
    expect(
      await api.control.db
        .selectFrom("replyable_targets")
        .select(({ fn }) => fn.countAll<number>().as("count"))
        .executeTakeFirstOrThrow(),
    ).toEqual({ count: 20 });
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("100 windows from 5 tenants, with seeded kills of the API and of workers, are each committed exactly once", async () => {
  const input = {
    windows: 100,
    tenants: 5,
    chatsPerTenant: 4,
    messagesPerWindow: 4,
    maxMachines: 8,
    apiKills: 3,
    seed: 7,
    leaseMs: 1500,
  };
  checkCommitScenario(await runCommitScenario(input, 150_000), input);
}, 160_000);
