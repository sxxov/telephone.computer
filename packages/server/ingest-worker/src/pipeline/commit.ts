import {
  COMMIT_RESULT_DOMAIN,
  commitResultValue,
  type CommitJob,
} from "@common/contracts/http/internal/commit";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { senderRef } from "@server/common/memory/participants";
import { digest } from "@server/common/platform/digest";
import { AppError } from "@server/common/platform/errors";
import type { ApiClient } from "../adapters/api-client";
import type { PipelineStep, WindowState } from "../pipeline";
import type { AdmittedWindow } from "../validate-window";
import { currentMessages } from "./source-edit";

/**
 * What the producing steps fill in, with the window's own usage; the commit
 * step adds the lease, the fence, the window, its sources, the attempt's
 * running usage totals and a history job's checkpoint.
 */
export type WindowResults = Omit<
  CommitJob,
  | "leaseGeneration"
  | "fenceGeneration"
  | "resultDigest"
  | "windowRef"
  | "sourceMessages"
  | "progress"
>;
export type UsageTotal = CommitJob["usage"][number];
type MessageEvent = Extract<SourceMessageEvent, { kind: "message" }>;

// One digest over a message's parts in stream order; the content itself never leaves the worker.
const SOURCE_CONTENT_DOMAIN = "source_content.v1";

/**
 * The window's messages as source identities: one per message at its
 * current revision (edits applied, deleted messages left out), its parts
 * folded into one digest.
 */
function sourceMessagesOf(
  window: r<AdmittedWindow>,
): CommitJob["sourceMessages"] {
  const current = currentMessages(window);
  const messages = new Map<string, r<MessageEvent>[]>();
  for (const event of current.parts) {
    const parts = messages.get(event.source.messageId);
    if (parts === undefined) messages.set(event.source.messageId, [event]);
    else parts.push(event);
  }
  return [...messages].map(([messageId, parts]) => {
    const first = parts[0]!;
    return {
      sourceMessageId: messageId,
      revision: current.revision(messageId),
      sentAt: new Date(first.sourceTimestamp).toISOString(),
      // The digest memories name their speaker and subject by (participants.ts).
      senderRef: senderRef(window.begin.chatKey, first.senderId),
      contentDigest: digest(
        SOURCE_CONTENT_DOMAIN,
        parts.map((part) => ({
          partId: part.source.partId ?? null,
          text: part.text,
          mediaHandle: part.mediaHandle ?? null,
        })),
      ),
    };
  });
}

/** The attempt's running usage totals: the earlier windows' plus this one's, per task. */
function runningTotals(
  prior: readonly r<UsageTotal>[],
  window: readonly r<UsageTotal>[],
): UsageTotal[] {
  const totals = new Map(prior.map((usage) => [usage.task, { ...usage }]));
  for (const usage of window) {
    const before = totals.get(usage.task);
    totals.set(
      usage.task,
      before === undefined
        ? { ...usage }
        : {
            ...usage,
            usageKnown: before.usageKnown && usage.usageKnown,
            inputTokens: before.inputTokens + usage.inputTokens,
            outputTokens: before.outputTokens + usage.outputTokens,
            reasoningTokens: before.reasoningTokens + usage.reasoningTokens,
            cachedTokens: before.cachedTokens + usage.cachedTokens,
            costMicros: before.costMicros + usage.costMicros,
            reservedCostMicros:
              before.reservedCostMicros + usage.reservedCostMicros,
          },
    );
  }
  return [...totals.values()];
}

/** The commit request for one window: results, lease, fence, window, checkpoint and digest. */
function commitBody(
  state: r<WindowState>,
  window: r<AdmittedWindow>,
  results: r<WindowResults>,
  usage: readonly r<UsageTotal>[],
): r<CommitJob> {
  const { job } = state;
  if (job.fenceGeneration === undefined)
    throw new AppError("commit_without_fence", {});
  const body = {
    ...results,
    usage,
    leaseGeneration: job.leaseGeneration,
    fenceGeneration: job.fenceGeneration,
    windowRef: state.ref,
    sourceMessages: sourceMessagesOf(window),
    ...(state.progress === undefined ? {} : { progress: state.progress }),
    resultDigest: "",
  };
  return {
    ...body,
    resultDigest: digest(COMMIT_RESULT_DOMAIN, commitResultValue(body)),
  };
}

/**
 * Sends the window's results once (target §4.1 step 8); the API's answer ends
 * a window job, or checkpoints a history job past the window.
 * `already_committed` is success: the receipt holds the first results. A
 * stale fence or a lost lease means a newer claim owns the chat.
 * `source_changed`: a message of the window was deleted or edited since it
 * was read; a history job retries from its checkpoint, any other job ends
 * and the device enqueues the window as it is now. `source_rejected`: the
 * edit is refused for good.
 */
export function commitStep(api: r<ApiClient>): PipelineStep {
  return {
    name: "commit",
    async run(state, signal) {
      if (state.results === undefined) return { kind: "skipped" };
      if (state.window === undefined)
        throw new AppError("commit_without_window", {});
      const usage = runningTotals(state.usage, state.results.usage);
      const answer = await api.commit(
        commitBody(state, state.window, state.results, usage),
        signal,
      );
      if (answer.kind === "stale_fence" || answer.kind === "lost")
        return { kind: "lost" };
      if (answer.kind === "source_changed")
        return {
          kind: "failed",
          code: "source_changed",
          retryable: state.job.job.kind === "history",
        };
      if (answer.kind === "source_rejected")
        return { kind: "failed", code: answer.code, retryable: false };
      state.committed = true;
      state.usage = usage;
      return { kind: "ok" };
    },
  };
}
