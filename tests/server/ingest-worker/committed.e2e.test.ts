import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import { syntheticEvents, windowDescriptor } from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  enqueueWindowJob,
  exitCode,
  lockedDevice,
  streamWindow,
  type WorkerHandles,
} from "../../support/worker-job";

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);

type MessageEvent = Extract<SourceMessageEvent, { kind: "message" }>;

/** The same messages as another device stores them: its own sequences, event ids and observed times. */
function onAnotherDevice(
  events: readonly r<MessageEvent>[],
  fromSeq: number,
): MessageEvent[] {
  return events.map((event, index) => ({
    ...event,
    source: { ...event.source },
    sequence: fromSeq + index,
    eventId: `other-event-${fromSeq + index}`,
    observedAt: "2026-10-13T00:00:00.000Z",
  }));
}

/** Streams one window to its own job; returns the steps it reported, its job state and the model calls it made. */
async function processWindow(
  api: WorkerHandles &
    Readonly<{ llm: Readonly<{ calls: readonly unknown[] }> }>,
  session: Awaited<ReturnType<typeof lockedDevice>>,
  events: readonly r<SourceMessageEvent>[],
) {
  const calls = api.llm.calls.length;
  const window = windowDescriptor(events, events[0]!.sequence);
  const jobId = await enqueueWindowJob(api, window);
  const machine = await bootedMachine(api, jobId);
  const socket = await connectToJob(api, session, jobId, machine.port);
  await streamWindow(socket, window, events);
  const steps: string[] = [];
  for (;;) {
    const frame = await socket.next();
    if (frame.kind !== "progress") {
      expect(frame).toEqual({
        kind: "done",
        summary: { processedCount: events.length },
      });
      break;
    }
    steps.push(frame.step);
  }
  expect(await exitCode(api, machine.machineId)).toBe(0);
  const job = await api.control.db
    .selectFrom("jobs")
    .select("state")
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
  return { steps, state: job.state, modelCalls: api.llm.calls.length - calls };
}

test("a window whose every message another device already committed completes without a model call", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    const session = await lockedDevice(api, "phone-committed");
    const first = syntheticEvents(20, 1);
    const uploaded = await processWindow(api, session, first);
    expect(uploaded).toMatchObject({
      steps: ["validate", "extract", "replyability", "commit"],
      state: "succeeded",
    });
    expect(uploaded.modelCalls).toBeGreaterThan(0);

    // The same 20 messages as another device planned them: another digest, so another job.
    const again = await processWindow(
      api,
      session,
      onAnotherDevice(first, 101),
    );
    expect(again).toEqual({
      steps: ["validate", "already_committed", "commit"],
      state: "succeeded",
      modelCalls: 0,
    });

    // One new message among committed ones is a window to extract.
    const mixed = [
      ...onAnotherDevice(first.slice(0, 5), 201),
      ...syntheticEvents(1, 206),
    ];
    expect(await processWindow(api, session, mixed)).toMatchObject({
      steps: ["validate", "extract", "replyability", "commit"],
      state: "succeeded",
    });

    const tenant = new Database(join(api.tenantsRoot, `${api.tenantId}.db`), {
      readonly: true,
    });
    try {
      const count = (sql: string) =>
        (tenant.query(sql).get() as { n: number }).n;
      // Each window committed a receipt; the sources are the 21 distinct messages.
      expect(count("SELECT COUNT(*) AS n FROM processing_receipts")).toBe(3);
      expect(count("SELECT COUNT(*) AS n FROM source_messages")).toBe(21);
    } finally {
      tenant.close();
    }
    expect(
      api.lines.some(
        (line) =>
          line.includes('"event":"source.status_read"') &&
          line.includes('"jobId"') &&
          line.includes('"count":20'),
      ),
    ).toBe(true);
  } finally {
    await api.cleanup();
  }
}, 120_000);
