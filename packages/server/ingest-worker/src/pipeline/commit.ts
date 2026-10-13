import {
  COMMIT_RESULT_DOMAIN,
  ORIGINAL_REVISION,
  commitResultValue,
  type CommitJob,
} from "@common/contracts/http/internal/commit";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { digest } from "@server/common/platform/digest";
import { AppError } from "@server/common/platform/errors";
import type { ApiClient } from "../adapters/api-client";
import type { ClaimedJob, PipelineStep } from "../pipeline";
import type { AdmittedWindow } from "../validate-window";

/** What the producing steps fill in; the commit step adds the lease, the fence, the window and its sources. */
export type WindowResults = Omit<
  CommitJob,
  | "leaseGeneration"
  | "fenceGeneration"
  | "resultDigest"
  | "windowRef"
  | "sourceMessages"
>;
type MessageEvent = Extract<SourceMessageEvent, { kind: "message" }>;

// A sender is stored as a digest, so the tenant DB never holds a network's sender id.
const SENDER_REF_DOMAIN = "sender_ref.v1";
// One digest over a message's parts in stream order; the content itself never leaves the worker.
const SOURCE_CONTENT_DOMAIN = "source_content.v1";

/** The window's messages as source identities: one per message, its parts folded into one digest. */
function sourceMessagesOf(
  window: r<AdmittedWindow>,
): CommitJob["sourceMessages"] {
  const messages = new Map<string, r<MessageEvent>[]>();
  for (const event of window.events) {
    if (event.kind !== "message") continue;
    const parts = messages.get(event.source.messageId);
    if (parts === undefined) messages.set(event.source.messageId, [event]);
    else parts.push(event);
  }
  return [...messages].map(([messageId, parts]) => {
    const first = parts[0]!;
    return {
      sourceMessageId: messageId,
      revision: ORIGINAL_REVISION,
      sentAt: new Date(first.sourceTimestamp).toISOString(),
      senderRef: digest(SENDER_REF_DOMAIN, [
        window.begin.chatKey,
        first.senderId,
      ]),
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

/** The commit request for one window: results, lease, fence, window and its digest. */
function commitBody(
  job: r<ClaimedJob>,
  window: r<AdmittedWindow>,
  results: r<WindowResults>,
): r<CommitJob> {
  if (job.window === undefined || job.fenceGeneration === undefined)
    throw new AppError("commit_without_fence", {});
  const body = {
    ...results,
    leaseGeneration: job.leaseGeneration,
    fenceGeneration: job.fenceGeneration,
    windowRef: job.window,
    sourceMessages: sourceMessagesOf(window),
    resultDigest: "",
  };
  return {
    ...body,
    resultDigest: digest(COMMIT_RESULT_DOMAIN, commitResultValue(body)),
  };
}

/**
 * Sends the window's results once (target §4.1 step 8); the API's answer ends
 * the job. `already_committed` is success: the receipt holds the first
 * results. A stale fence or a lost lease means a newer claim owns the chat.
 */
export function commitStep(api: r<ApiClient>): PipelineStep {
  return {
    name: "commit",
    async run(state, signal) {
      if (state.results === undefined) return { kind: "skipped" };
      if (state.window === undefined)
        throw new AppError("commit_without_window", {});
      const answer = await api.commit(
        commitBody(state.job, state.window, state.results),
        signal,
      );
      if (answer.kind === "stale_fence" || answer.kind === "lost")
        return { kind: "lost" };
      state.committed = true;
      return { kind: "ok" };
    },
  };
}
