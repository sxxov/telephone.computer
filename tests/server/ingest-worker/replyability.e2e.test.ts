import { ListReplyableResult } from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { createLogger } from "@server/common/platform/logger";
import type { ClassifyReplyabilityInput } from "@server/common/suggest/replyability";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";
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
const MESSAGES = 1000;
const WINDOW = 100;
const T0 = Date.UTC(2026, 9, 1);

/**
 * A 1,000-message chat, a message a minute: every fifth message asks a
 * question, the rest is chatter. A third of the messages are the owner's.
 */
function chatEvents(fromSeq: number, count: number): SourceMessageEvent[] {
  return syntheticEvents(count, fromSeq).map((event) => ({
    ...event,
    sourceTimestamp: new Date(T0 + event.sequence * 60_000).toISOString(),
    text:
      event.sequence % 5 === 0
        ? `Are you coming on day ${event.sequence}?`
        : "ok haha",
  }));
}

/** A fake model: a target is replyable when it asks a question; every answer adds an id it was not given. */
function byQuestion(input: r<ClassifyReplyabilityInput>) {
  const text = new Map(input.messages.map((item) => [item.id, item.text]));
  return {
    targets: [
      ...input.targets.map((id) => ({
        id,
        replyable: text.get(id)!.endsWith("?"),
      })),
      { id: "s9999", replyable: true },
    ],
  };
}

/** Streams one window to its own job and waits for the worker to commit it and exit 0. */
async function processWindow(
  api: WorkerHandles,
  session: Awaited<ReturnType<typeof lockedDevice>>,
  events: readonly r<SourceMessageEvent>[],
) {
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
  expect(steps).toEqual(["validate", "extract", "replyability", "commit"]);
  expect(await exitCode(api, machine.machineId)).toBe(0);
}

test("a 1,000-message chat is classified in one call per window, flags reach the listing, and foreign ids are counted", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answerReplyability(byQuestion);
    const session = await lockedDevice(api, "phone-replyability");
    const windows = Array.from({ length: MESSAGES / WINDOW }, (_, index) =>
      chatEvents(1 + index * WINDOW, WINDOW),
    );
    const started = performance.now();
    for (const events of windows) await processWindow(api, session, events);
    const chatMs = performance.now() - started;

    const classified = api.llm.calls.flatMap((call) =>
      call.task === "classify_replyability" ? [call.input] : [],
    );
    // One call per window against the legacy one call per message: a hundredfold fewer.
    expect(classified).toHaveLength(MESSAGES / WINDOW);
    expect(classified.length * 10).toBeLessThanOrEqual(MESSAGES);
    // Each call carried its whole window, and every incoming message was a target once.
    expect(classified.every((input) => input.messages.length === WINDOW)).toBe(
      true,
    );
    const incoming = windows
      .flat()
      .filter((event) => event.kind === "message" && event.senderId !== "self");
    expect(
      classified.reduce((sum, input) => sum + input.targets.length, 0),
    ).toBe(incoming.length);

    // Incoming questions only: the owner's questions are never targets.
    const questions = incoming.filter((event) => event.sequence % 5 === 0);
    const flagged = await api.control.db
      .selectFrom("replyable_targets")
      .select(["source_message_id", "sent_at", "canonical_chat_id"])
      .orderBy("sent_at")
      .execute();
    expect(flagged.map((row) => row.source_message_id)).toEqual(
      questions.map((event) => event.source.messageId),
    );
    expect(
      flagged.every(
        (row) => row.canonical_chat_id === chatKeyOf(SYNTHETIC_CHAT),
      ),
    ).toBe(true);

    // The owner's app reads the same targets, with the watermark at the last message.
    const owner = await api.session(0);
    const params = new URLSearchParams({
      chatKey: chatKeyOf(SYNTHETIC_CHAT),
      from: new Date(T0).toISOString(),
      to: new Date(T0 + (MESSAGES + 1) * 60_000).toISOString(),
      limit: "100",
    });
    const response = await owner(
      `/v2/groups/${api.groupId}/replyable?${params.toString()}`,
    );
    const listing = parseResponse(ListReplyableResult, await response.json());
    if (listing instanceof type.errors || listing.kind !== "replyable")
      throw new Error("Expected a replyable listing");
    expect(listing.items.map((item) => item.sourceMessageId)).toEqual(
      questions.slice(0, 100).map((event) => event.source.messageId),
    );
    expect(listing.watermark).toEqual({
      processedThroughAt: new Date(T0 + MESSAGES * 60_000).toISOString(),
    });

    // Dropped ids are counted as metrics, never silent.
    const metrics = await (await fetch(`${api.privateUrl()}/metrics`)).text();
    expect(metrics).toContain(
      'replyability_ids_rejected_total{code="foreign"} 10',
    );
    expect(metrics).toContain(
      `replyability_targets_total{state="flagged"} ${questions.length}`,
    );
    createLogger({ service: "test", strict: true }).info(
      "worker.chat_classified",
      {
        count: classified.length,
        durationMs: Math.round(chatMs),
      },
    );
  } finally {
    await api.cleanup();
  }
}, 180_000);
