// A worker entrypoint for commit tests: the production worker process with a
// fake model step that returns different results on every call, injected
// through the step factory. With COMMIT_WINDOW=none it also stands in for the
// device with a synthetic window, and SIGKILLs itself at seeded points.
import { ORIGINAL_REVISION } from "@common/contracts/http/internal/commit";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { digest } from "@server/common/platform/digest";
import {
  windowSteps,
  type ClaimedJob,
  type PipelineStep,
  type StepFactory,
} from "@server/ingest-worker/pipeline";
import { commitStep } from "@server/ingest-worker/pipeline/commit";
import { embedStep } from "@server/ingest-worker/pipeline/embed";
import { runWorkerProcess } from "@server/ingest-worker/process";
import { type } from "arktype";
import { randomUUID } from "node:crypto";
import { fakeExtraction, sentAtOf } from "./commit-results";
import { fakeEmbedder } from "./embedder-fake";

const Env = type({
  COMMIT_WINDOW: "'device' | 'none'",
  "COMMIT_KILL_SEED?": "string.integer.parse",
  "COMMIT_EVIDENCE_URL?": "string > 0",
});
const env = Env.assert(process.env);
type KillPoint = "before_commit" | "mid_commit" | "after_commit";
type ApiClient = Parameters<StepFactory>[1];

/** Seeded per job and attempt; only the first two attempts die, so every job can finish. */
function killPoint(job: r<ClaimedJob>): KillPoint | null {
  if (env.COMMIT_KILL_SEED === undefined || job.job.attempt > 2) return null;
  const roll =
    Number.parseInt(
      digest("worker_kill", [
        env.COMMIT_KILL_SEED,
        job.job.id,
        job.job.attempt,
      ]).slice(0, 8),
      16,
    ) % 100;
  if (roll < 8) return "before_commit";
  if (roll < 12) return "mid_commit";
  if (roll < 16) return "after_commit";
  return null;
}

async function die(job: r<ClaimedJob>, point: KillPoint): Promise<never> {
  if (env.COMMIT_EVIDENCE_URL !== undefined)
    await fetch(env.COMMIT_EVIDENCE_URL, {
      method: "POST",
      body: JSON.stringify({
        event: "worker_kill",
        point,
        jobId: job.job.id,
        attempt: job.job.attempt,
      }),
    });
  process.kill(process.pid, "SIGKILL");
  return new Promise<never>(() => undefined);
}

const CHAT = {
  network: "whatsapp",
  accountId: "account",
  conversationId: "conversation",
} as const;

/** The device's part: the job's window as synthetic events, without a stream. */
const syntheticWindow: PipelineStep = {
  name: "validate",
  async run(state) {
    const window = state.job.window!;
    const events: SourceMessageEvent[] = [];
    for (
      let sequence = window.fromSeq;
      sequence <= window.throughSeq;
      sequence++
    )
      events.push({
        kind: "message",
        sequence,
        eventId: `e-${sequence}`,
        observedAt: null,
        source: { chat: CHAT, messageId: `m-${sequence}`, partId: "0" },
        senderId: sequence % 3 === 0 ? "self" : "peer",
        sourceTimestamp: sentAtOf(sequence),
        originalMessageAt: null,
        text: `message ${sequence}`,
      });
    state.window = {
      begin: {
        kind: "window_begin",
        ...window,
        selfSenderIds: ["self"],
        participants: [],
        contextScope: {
          connectionId: "a".repeat(48),
          generation: "b".repeat(48),
          chat: CHAT,
        },
      },
      events,
      bytes: 0,
    };
    return { kind: "ok" };
  },
};

/** A fake model: valid results, different on every call, from the window's messages. */
const fakeExtract: PipelineStep = {
  name: "extract",
  async run(state) {
    if (killPoint(state.job) === "before_commit")
      await die(state.job, "before_commit");
    const sources = state.window!.events.flatMap((event) =>
      event.kind === "message"
        ? [
            {
              sourceMessageId: event.source.messageId,
              revision: ORIGINAL_REVISION,
              sentAt: new Date(event.sourceTimestamp).toISOString(),
            },
          ]
        : [],
    );
    state.results = fakeExtraction(state.job.window!, sources, randomUUID());
    return { kind: "ok" };
  },
};

/** The production commit step, with the worker dying while or after it commits. */
function killableCommit(api: ApiClient): PipelineStep {
  return {
    name: "commit",
    run(state, signal) {
      const point = killPoint(state.job);
      if (point !== "mid_commit" && point !== "after_commit")
        return commitStep(api).run(state, signal);
      const dying: ApiClient = {
        ...api,
        commit: async (body, commitSignal) => {
          const sent = api.commit(body, commitSignal);
          if (point === "mid_commit") {
            void sent.then(
              () => undefined,
              (error: unknown) => error,
            );
            await Bun.sleep(2);
            return die(state.job, point);
          }
          await sent;
          return die(state.job, point);
        },
      };
      return commitStep(dying).run(state, signal);
    },
  };
}

// The production embed step on the real gateway with a fake embeddings transport.
const embedder = fakeEmbedder();

await runWorkerProcess((admitted, api) =>
  env.COMMIT_WINDOW === "device"
    ? windowSteps(admitted, api, [fakeExtract], embedder)
    : [syntheticWindow, fakeExtract, embedStep(embedder), killableCommit(api)],
);
