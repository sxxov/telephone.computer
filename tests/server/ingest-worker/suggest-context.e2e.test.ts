import type {
  SourceMessageEvent,
  WorkerFrame,
} from "@common/contracts/ws/job-stream";
import { SUGGEST_CONTEXT_CALLS } from "@server/ingest-worker/limits";
import { targetKey } from "@server/common/suggest/target-key";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { contextAnswer } from "../../support/history-source-context";
import type { SuggestionTurn, ToolCalls } from "../../support/llm-server";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  CONTEXT_SCOPE,
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  exitCode,
  jobRow,
  streamWindow,
} from "../../support/worker-job";

// A suggest job's model asks the requesting device for messages older than the
// ones it streamed (C32, target §4.2): the worker sends the model's context
// calls over the job socket, scoped to the streamed chat, within the
// per-target budget, and the options use the earlier message the device returned.

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);
const CHAT = chatKeyOf(SYNTHETIC_CHAT);
const PLAN = "Hike plan: we meet at 7:30 at the trailhead";
type ContextCall = Extract<WorkerFrame, { kind: "context_call" }>;
type Row = { sequence: string; text: string; source: { messageId: string } };

/** Forty messages; the twelfth holds the plan, the last asks about it. */
function chatEvents(): SourceMessageEvent[] {
  return syntheticEvents(40, 1).map((event) => ({
    ...event,
    sourceTimestamp: new Date(
      Date.UTC(2026, 9, 1) + event.sequence * 3_600_000,
    ).toISOString(),
    text:
      event.sequence === 12
        ? PLAN
        : event.sequence === 40
          ? "What time again?"
          : `chatter ${event.sequence}`,
  }));
}

/** Every row the device has returned so far, from the turns' tool outputs. */
function rowsOf(turn: r<SuggestionTurn>): Row[] {
  return turn.outputs.flatMap((output) => {
    const result = (output as { result?: { rows?: Row[] } }).result;
    return result?.rows ?? [];
  });
}

/**
 * A greedy model: while it may call tools it asks for three a turn, reading
 * back from the oldest message it has seen; once it must answer, it states the
 * plan it found.
 */
function greedyModel(
  input: r<{ targetId?: string }>,
  turn: r<SuggestionTurn>,
): ToolCalls | { options: { text: string }[] } {
  const rows = rowsOf(turn);
  if (turn.toolChoice === "auto") {
    const oldest = rows.reduce<Row | undefined>(
      (found, row) =>
        found === undefined || Number(row.sequence) < Number(found.sequence)
          ? row
          : found,
      undefined,
    );
    const anchor = {
      messageId: oldest?.source.messageId ?? input.targetId!,
      partId: null,
      revisionId: null,
    };
    const before = {
      anchor,
      direction: "before",
      limit: 16,
      continuation: null,
    };
    return {
      kind: "tool_calls",
      calls: [
        { name: "context_neighbors", arguments: before },
        { name: "context_ids", arguments: { sources: [anchor] } },
        { name: "context_ids", arguments: { sources: [anchor] } },
      ],
    };
  }
  const plan = rows.find((row) => row.text.includes("7:30"));
  return {
    options: [
      { text: plan === undefined ? "No idea" : "7:30 at the trailhead" },
      { text: "We meet at 7:30, see you there" },
      { text: "7:30! Bring water" },
    ],
  };
}

test("a suggest job's options use an earlier message the device returned, within the target's call budget", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answerSuggestion(greedyModel);
    const session = await api.session();
    const deviceId = await registerDevice(session, "phone-context");
    const { access_epoch: accessEpoch } = await api.control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", api.groupId)
      .executeTakeFirstOrThrow();
    const target = targetKey({
      network: "whatsapp",
      canonicalChatId: CHAT,
      sourceMessageId: "message-40",
    });
    const enqueued = await api.jobs.enqueue(
      {
        kind: "suggest",
        idempotencyKey: "suggest-context",
        priority: 0,
        payload: {
          tenantId: api.tenantId,
          chatKey: CHAT,
          groupId: api.groupId,
          targetKey: target,
          sourceMessageId: "message-40",
          accessEpoch,
          requestingDeviceId: deviceId,
        },
      },
      new AbortController().signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Suggest not enqueued");
    const events = chatEvents();
    // The device streams the target and the eight messages before it.
    const streamed = events.slice(31);
    const machine = await bootedMachine(api, enqueued.jobId);
    const socket = await connectToJob(
      api,
      session,
      enqueued.jobId,
      machine.port,
    );
    await streamWindow(socket, windowDescriptor(streamed, 32), streamed);
    const asked: ContextCall[] = [];
    for (;;) {
      const frame = await socket.next();
      if (frame.kind === "progress") continue;
      if (frame.kind !== "context_call") {
        expect(frame).toEqual({
          kind: "done",
          summary: { processedCount: streamed.length },
        });
        break;
      }
      asked.push(frame);
      socket.send({
        kind: "context_result",
        callId: frame.callId,
        result: contextAnswer(frame.query, events),
      });
    }
    expect(await exitCode(api, machine.machineId)).toBe(0);
    expect(await jobRow(api, enqueued.jobId)).toMatchObject({
      state: "succeeded",
    });

    // The device answered exactly the target's budget; the model's extra calls never reached it.
    expect(asked).toHaveLength(SUGGEST_CONTEXT_CALLS);
    expect(asked[0]!.query).toMatchObject({
      kind: "local_neighbors",
      connectionId: CONTEXT_SCOPE.connectionId,
      chat: SYNTHETIC_CHAT,
      anchor: { chat: SYNTHETIC_CHAT, messageId: "message-40" },
      direction: "before",
    });
    expect(asked[3]!.query).toMatchObject({
      kind: "local_neighbors",
      anchor: { messageId: "message-24" },
    });
    const turns = api.llm.calls.flatMap((call) =>
      call.task === "generate_suggestion" ? [call] : [],
    );
    expect(turns.map((call) => call.turn.toolChoice)).toEqual([
      "auto",
      "auto",
      "none",
    ]);
    expect(turns[0]!.input.targetId).toBe("target");
    expect(turns[0]!.turn.tools).toContain("context_neighbors");
    expect(
      turns[2]!.turn.outputs.filter(
        (output) =>
          (output as { error?: string }).error === "call_budget_exhausted",
      ),
    ).toHaveLength(2);

    // The cached options state the plan from message 12, which the device never streamed.
    const cached = await api.control.db
      .selectFrom("suggestion_cache")
      .select(["options", "generation"])
      .where("target_key", "=", target)
      .executeTakeFirstOrThrow();
    expect(cached.generation).toBe(enqueued.jobId);
    expect(JSON.parse(cached.options)).toEqual([
      { text: "7:30 at the trailhead" },
      { text: "We meet at 7:30, see you there" },
      { text: "7:30! Bring water" },
    ]);
  } finally {
    await api.cleanup();
  }
}, 120_000);
