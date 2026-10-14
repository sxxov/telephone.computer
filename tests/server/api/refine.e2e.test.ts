import { RefineSuggestionResult } from "@common/contracts/http/refine";
import { parseResponse } from "@common/contracts/parse-response";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { refinedFill } from "@common/contracts/ws/refine";
import { createLogger } from "@server/common/platform/logger";
import type { ExtractWindowInput } from "@server/common/memory/extract";
import type { ClassifyReplyabilityInput } from "@server/common/suggest/replyability";
import { targetKey } from "@server/common/suggest/target-key";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
  requestTicket,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  exitCode,
  jobRow,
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
const T0 = Date.UTC(2026, 9, 12);
const CHAT = chatKeyOf(SYNTHETIC_CHAT);
const DRAFT = "ok i come at 8 bring the cake";
const INSTRUCTION = "warmer, and say I can't wait";
// Refinements timed end to end: the wand's request to the revision on the device.
const LATENCY_SAMPLES = 20;
const logger = createLogger({ service: "test", strict: true });
type Session = Awaited<ReturnType<typeof lockedDevice>>;

/** Twenty messages a minute apart; every fifth is the peer's question, the 3rd states the place. */
function chatEvents(): SourceMessageEvent[] {
  return syntheticEvents(20, 1).map((event) => ({
    ...event,
    senderId: event.sequence % 5 === 0 ? "peer" : event.senderId,
    sourceTimestamp: new Date(T0 + event.sequence * 60_000).toISOString(),
    text:
      event.sequence % 5 === 0
        ? `Are you coming to dinner on day ${event.sequence}?`
        : event.sequence === 3
          ? "Fact: dinner is at Restoran Melur"
          : `chatter ${event.sequence}`,
  }));
}

function byQuestion(input: r<ClassifyReplyabilityInput>) {
  const text = new Map(input.messages.map((item) => [item.id, item.text]));
  return {
    targets: input.targets.map((id) => ({
      id,
      replyable: text.get(id)!.endsWith("?"),
    })),
  };
}

/** One memory per fact message, spoken by its sender. */
function rememberFacts(input: r<ExtractWindowInput>) {
  return {
    memories: input.messages
      .filter((message) => message.text.startsWith("Fact"))
      .map((message) => ({
        content: `Remembered: ${message.text}`,
        sourceRefIds: [message.id],
        speakerRef: message.sender,
        subjectRef: null,
        supersedesIds: [],
        calendar: [],
      })),
  };
}

function targetOf(sequence: number) {
  return targetKey({
    network: "whatsapp",
    canonicalChatId: CHAT,
    sourceMessageId: `message-${sequence}`,
  });
}

async function refine(
  session: Session,
  body: r<Record<string, unknown>>,
): Promise<{ status: number; result: RefineSuggestionResult }> {
  const response = await session("/v2/suggestions/refine", body);
  const result = parseResponse(RefineSuggestionResult, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error(`Invalid refine answer (${response.status})`);
  return { status: response.status, result };
}

async function enqueued(
  session: Session,
  groupId: string,
  draftRevision: number,
) {
  const answer = await refine(session, {
    groupId,
    chatKey: CHAT,
    targetKey: targetOf(15),
    draftRevision,
  });
  if (answer.result.kind !== "enqueued")
    throw new Error(`Refine not enqueued: ${answer.result.kind}`);
  expect(answer.status).toBe(201);
  return answer.result.jobId;
}

/** The window job that flags the chat's questions, caches their options and commits the place's memory. */
async function processChat(
  api: WorkerHandles & Readonly<{ groupId: string }>,
  owner: Session,
  events: readonly r<SourceMessageEvent>[],
) {
  const window = windowDescriptor(events, 1);
  const result = await api.jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `window-${window.digest}`,
      priority: 0,
      groupId: api.groupId,
      payload: { tenantId: api.tenantId, ...window, uploadLockGeneration: 1 },
    },
    new AbortController().signal,
  );
  if (result.kind !== "enqueued") throw new Error("Window not enqueued");
  const machine = await bootedMachine(api, result.jobId);
  const socket = await connectToJob(api, owner, result.jobId, machine.port);
  await streamWindow(socket, window, events);
  for (;;) if ((await socket.next()).kind === "done") break;
  expect(await exitCode(api, machine.machineId)).toBe(0);
}

/**
 * The device's whole refinement: its draft, then its target window (the
 * draft may come first); returns what the worker sent, when its first frame
 * arrived, and how the worker exited.
 */
async function streamDraft(
  api: WorkerHandles,
  owner: Session,
  jobId: string,
  target: readonly r<SourceMessageEvent>[],
  draft: r<{ draftRevision: number; text: string; instruction: string }>,
) {
  const machine = await bootedMachine(api, jobId);
  const socket = await connectToJob(api, owner, jobId, machine.port);
  socket.send({ kind: "draft", ...draft });
  await streamWindow(socket, windowDescriptor(target, 7), target);
  const first = await socket.next();
  const receivedAt = performance.now();
  const second = first.kind === "refined" ? await socket.next() : undefined;
  const exit = await exitCode(api, machine.machineId);
  return { first, second, exit, receivedAt };
}

async function cacheRows(api: WorkerHandles) {
  return {
    cache: await api.control.db
      .selectFrom("suggestion_cache")
      .selectAll()
      .orderBy("id")
      .execute(),
    dependencies: await api.control.db
      .selectFrom("suggestion_dependencies")
      .selectAll()
      .orderBy("memory_id")
      .execute(),
  };
}

function percentile(samples: readonly number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return Math.round(
    sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!,
  );
}

test("the wand's revision reaches only the requesting device, writes no cache row and records the job's usage", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answerReplyability(byQuestion);
    api.llm.answer(rememberFacts);
    const owner = await lockedDevice(api, "phone-refine");
    const events = chatEvents();
    await processChat(api, owner, events);
    const before = await cacheRows(api);
    expect(before.cache).toHaveLength(4);

    const jobId = await enqueued(owner, api.groupId, 4);
    expect(
      await api.control.db
        .selectFrom("jobs")
        .select(["kind", "tenant_id", "chat_key", "group_id"])
        .where("id", "=", jobId)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      kind: "refine",
      tenant_id: api.tenantId,
      chat_key: CHAT,
      group_id: api.groupId,
    });
    // Only the device that pressed the wand may stream the job.
    const otherDevice = await api.session();
    await registerDevice(otherDevice, "phone-refine-2");
    expect((await requestTicket(otherDevice, jobId)).result).toEqual({
      kind: "not_requesting_device",
    });
    const member = await api.session(1);
    await registerDevice(member, "phone-member");
    expect((await requestTicket(member, jobId)).result).toEqual({
      kind: "unknown_job",
    });

    const draft = { draftRevision: 4, text: DRAFT, instruction: INSTRUCTION };
    const answered = await streamDraft(
      api,
      owner,
      jobId,
      events.slice(6, 15),
      draft,
    );
    expect(answered).toEqual({
      first: {
        kind: "refined",
        draftRevision: 4,
        text: `Revised (${INSTRUCTION}): ${DRAFT}`,
      },
      second: { kind: "done", summary: { processedCount: 9 } },
      exit: 0,
      receivedAt: expect.any(Number),
    });
    // The model read the draft, the instruction, the target, the eight messages before it and the
    // group's memory of the place.
    const call = api.llm.calls
      .filter((item) => item.task === "refine_suggestion")
      .at(-1);
    if (call?.task !== "refine_suggestion") throw new Error("No refine call");
    expect(call.input).toMatchObject({
      draft: DRAFT,
      instruction: INSTRUCTION,
      target: "Are you coming to dinner on day 15?",
    });
    expect(call.input.recentMessages).toHaveLength(8);
    expect(call.input.memories.join("")).toContain("Restoran Melur");

    // Nothing was cached; the job completed with its usage, and no draft text reached the API.
    expect(await cacheRows(api)).toEqual(before);
    expect(await jobRow(api, jobId)).toMatchObject({ state: "succeeded" });
    const usage = await api.control.db
      .selectFrom("usage_ledger")
      .select(["task", "group_id", "tenant_id"])
      .where("job_id", "=", jobId)
      .orderBy("task")
      .execute();
    expect(usage).toEqual([
      { task: "embed", group_id: api.groupId, tenant_id: api.tenantId },
      {
        task: "refine_suggestion",
        group_id: api.groupId,
        tenant_id: api.tenantId,
      },
    ]);
    const jobs = await api.control.db
      .selectFrom("jobs")
      .select(["payload", "result_summary"])
      .execute();
    for (const text of [DRAFT, INSTRUCTION, "Revised"]) {
      expect(api.lines.some((line) => line.includes(text))).toBe(false);
      expect(JSON.stringify(jobs)).not.toContain(text);
    }
    // The device keeps the revision only for the draft revision it asked about (client contract).
    if (answered.first.kind !== "refined") throw new Error("Not refined");
    expect(refinedFill(answered.first, 4)).toEqual({
      kind: "fill",
      text: answered.first.text,
    });
    expect(refinedFill(answered.first, 5)).toEqual({ kind: "stale" });
  } finally {
    await api.cleanup();
  }
}, 180_000);

test("a draft for another revision fails the job, and refusals name why", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answerReplyability(byQuestion);
    const owner = await lockedDevice(api, "phone-refine-stale");
    const events = chatEvents();
    await processChat(api, owner, events);

    const jobId = await enqueued(owner, api.groupId, 7);
    const stale = await streamDraft(api, owner, jobId, events.slice(6, 15), {
      draftRevision: 6,
      text: DRAFT,
      instruction: INSTRUCTION,
    });
    expect(stale).toEqual({
      first: { kind: "error", code: "invalid_frame" },
      second: undefined,
      exit: 1,
      receivedAt: expect.any(Number),
    });
    expect(await jobRow(api, jobId)).toMatchObject({
      state: "failed_final",
      error_code: "invalid_frame",
    });
    expect(
      api.llm.calls.some((call) => call.task === "refine_suggestion"),
    ).toBe(false);

    const ask = (session: Session, body: r<Record<string, unknown>>) =>
      refine(session, {
        groupId: api.groupId,
        chatKey: CHAT,
        targetKey: targetOf(15),
        draftRevision: 1,
        ...body,
      });
    // A message that needs no reply has no target; another group is not the caller's.
    expect(await ask(owner, { targetKey: targetOf(14) })).toEqual({
      status: 409,
      result: { kind: "not_replyable" },
    });
    expect(await ask(owner, { groupId: api.otherGroupId })).toEqual({
      status: 403,
      result: { kind: "not_authorized" },
    });
    // A target of another chat is not refined from this one (C45).
    const elsewhere = "e".repeat(64);
    await api.control.db
      .insertInto("replyable_targets")
      .values({
        target_key: elsewhere,
        network: "whatsapp",
        canonical_chat_id: "f".repeat(64),
        source_message_id: "message-elsewhere",
        sent_at: T0,
        classified_at: T0,
      })
      .execute();
    expect(await ask(owner, { targetKey: elsewhere })).toEqual({
      status: 403,
      result: { kind: "not_authorized" },
    });
    // A member who never registered the chat cannot stream its target.
    const member = await api.session(1);
    await registerDevice(member, "phone-member-refine");
    expect(await ask(member, {})).toEqual({
      status: 409,
      result: { kind: "unknown_chat" },
    });
    // The request is content-free: a draft in it is refused.
    const content = await owner("/v2/suggestions/refine", {
      groupId: api.groupId,
      chatKey: CHAT,
      targetKey: targetOf(15),
      draftRevision: 1,
      text: DRAFT,
    });
    expect([content.status, await content.json()]).toEqual([
      400,
      { kind: "invalid_request" },
    ]);
  } finally {
    await api.cleanup();
  }
}, 180_000);

test("refinement latency end to end through local machines and a fake model is recorded", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answerReplyability(byQuestion);
    const owner = await lockedDevice(api, "phone-refine-latency");
    const events = chatEvents();
    await processChat(api, owner, events);
    const samples: number[] = [];
    for (let revision = 1; revision <= LATENCY_SAMPLES; revision++) {
      const started = performance.now();
      const jobId = await enqueued(owner, api.groupId, revision);
      const answered = await streamDraft(
        api,
        owner,
        jobId,
        events.slice(6, 15),
        { draftRevision: revision, text: DRAFT, instruction: INSTRUCTION },
      );
      samples.push(answered.receivedAt - started);
      expect(answered.first).toMatchObject({
        kind: "refined",
        draftRevision: revision,
      });
    }
    for (const [label, p] of [
      ["p50", 0.5],
      ["p95", 0.95],
    ] as const)
      logger.info("refine.latency", {
        kind: label,
        count: samples.length,
        durationMs: percentile(samples, p),
      });
    expect(samples).toHaveLength(LATENCY_SAMPLES);
  } finally {
    await api.cleanup();
  }
}, 300_000);
