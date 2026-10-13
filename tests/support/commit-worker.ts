// A worker entrypoint for commit tests: the production worker process with a
// fake model step that returns different results on every call, injected
// through the step factory. With COMMIT_WINDOW=none it also stands in for the
// device with a synthetic window, and SIGKILLs itself at seeded points.
import { ORIGINAL_REVISION } from "@common/contracts/http/internal/commit";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { digest } from "@server/common/platform/digest";
import {
  windowSteps,
  type PipelineStep,
  type StepFactory,
  type WindowState,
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
  /** A history job's time budget; the production ten minutes when unset. */
  "COMMIT_HISTORY_BUDGET_MS?": "string.integer.parse",
});
const env = Env.assert(process.env);
type KillPoint = "before_commit" | "mid_commit" | "after_commit";
// A history job rolls once per window, so each window's chance is spread to about one kill per 20 windows.
const HISTORY_KILL_SPREAD = 320;
type ApiClient = Parameters<StepFactory>[1];

/**
 * Seeded per job and attempt (and a history job's window); only the first
 * two attempts die, so every job can finish.
 */
function killPoint(state: r<WindowState>): KillPoint | null {
  const { job } = state;
  if (env.COMMIT_KILL_SEED === undefined || job.job.attempt > 2) return null;
  const roll =
    Number.parseInt(
      // A history job's kills follow its windows, which a scenario plans deterministically.
      digest("worker_kill", [
        env.COMMIT_KILL_SEED,
        job.history === undefined ? job.job.id : state.ref.digest,
        job.job.attempt,
      ]).slice(0, 8),
      16,
    ) % (job.history === undefined ? 100 : HISTORY_KILL_SPREAD);
  if (roll < 8) return "before_commit";
  if (roll < 12) return "mid_commit";
  if (roll < 16) return "after_commit";
  return null;
}

/** A history window's extraction, reported so a test can see where each attempt resumed. */
async function report(state: r<WindowState>): Promise<void> {
  if (env.COMMIT_EVIDENCE_URL === undefined || state.job.history === undefined)
    return;
  await fetch(env.COMMIT_EVIDENCE_URL, {
    method: "POST",
    body: JSON.stringify({
      event: "extract",
      jobId: state.job.job.id,
      attempt: state.job.job.attempt,
      window: state.ref.digest,
    }),
  });
}

async function die(state: r<WindowState>, point: KillPoint): Promise<never> {
  const { job } = state;
  if (env.COMMIT_EVIDENCE_URL !== undefined)
    await fetch(env.COMMIT_EVIDENCE_URL, {
      method: "POST",
      body: JSON.stringify({
        event: "worker_kill",
        point,
        jobId: job.job.id,
        attempt: job.job.attempt,
        ...(job.history === undefined ? {} : { window: state.ref.digest }),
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
    const window = state.ref;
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
    await report(state);
    if (killPoint(state) === "before_commit") await die(state, "before_commit");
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
    state.results = fakeExtraction(state.ref, sources, randomUUID());
    return { kind: "ok" };
  },
};

/** The production commit step, with the worker dying while or after it commits. */
function killableCommit(api: ApiClient): PipelineStep {
  return {
    name: "commit",
    run(state, signal) {
      const point = killPoint(state);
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
            return die(state, point);
          }
          await sent;
          return die(state, point);
        },
      };
      return commitStep(dying).run(state, signal);
    },
  };
}

// The production embed step on the real gateway with a fake embeddings transport.
const embedder = fakeEmbedder();

await runWorkerProcess(
  (admitted, api) =>
    env.COMMIT_WINDOW === "device"
      ? windowSteps(admitted, api, [fakeExtract], embedder)
      : [
          syntheticWindow,
          fakeExtract,
          embedStep(embedder),
          killableCommit(api),
        ],
  ...(env.COMMIT_HISTORY_BUDGET_MS === undefined
    ? []
    : [env.COMMIT_HISTORY_BUDGET_MS]),
);
