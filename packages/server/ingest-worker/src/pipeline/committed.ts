import { MAX_SOURCE_STATUS_MESSAGES } from "@common/contracts/limits";
import { extractionKey } from "@server/common/memory/extract";
import { AppError } from "@server/common/platform/errors";
import type { ApiClient } from "../adapters/api-client";
import type { Llm, PipelineStep, WindowState } from "../pipeline";
import type { AdmittedWindow } from "../validate-window";
import { currentMessages } from "./source-edit";

type Source = { sourceMessageId: string; revision: string };

/** The window's messages at their current revisions, once each: what its commit would list. */
function windowSources(window: r<AdmittedWindow>): Source[] {
  const current = currentMessages(window);
  const ids = new Set(current.parts.map((part) => part.source.messageId));
  return [...ids].map((id) => ({
    sourceMessageId: id,
    revision: current.revision(id),
  }));
}

/** Whether the owner's tenant holds every one of `sources`, asked in bounded requests. */
async function allCommitted(
  api: r<ApiClient>,
  state: r<WindowState>,
  sources: readonly r<Source>[],
  signal: AbortSignal,
): Promise<boolean | "lost"> {
  for (
    let start = 0;
    start < sources.length;
    start += MAX_SOURCE_STATUS_MESSAGES
  ) {
    const asked = sources.slice(start, start + MAX_SOURCE_STATUS_MESSAGES);
    const answer = await api.sourceStatus(
      state.job.leaseGeneration,
      asked,
      signal,
    );
    if (answer.kind === "lost") return "lost";
    // A window or history job always processes a chat of its owner's.
    if (answer.kind !== "status")
      throw new AppError("source_status_refused", {});
    if (answer.committed.length !== asked.length)
      throw new AppError("api_invalid_response", {});
    if (answer.committed.includes(false)) return false;
  }
  return true;
}

/**
 * Before any model call (M3b): when the owner's tenant already holds every
 * message of a window or history window at its revision, as when another
 * device of the owner uploaded it, the window's results are an empty
 * extraction under its own extraction key, and the steps that would call a
 * model are skipped. The commit still runs, so a history run counts the
 * window processed and a replay finds its receipt. A `source_change` job is
 * never settled here: its edit report recorded its revision before it ran.
 */
export function committedStep(llm: Llm, api: r<ApiClient>): PipelineStep {
  return {
    name: "already_committed",
    async run(state, signal) {
      if (state.window === undefined)
        throw new AppError("committed_without_window", {});
      const kind = state.job.job.kind;
      if (kind !== "window" && kind !== "history") return { kind: "skipped" };
      const sources = windowSources(state.window);
      if (sources.length === 0) return { kind: "skipped" };
      const committed = await allCommitted(api, state, sources, signal);
      if (committed === "lost") return { kind: "lost" };
      if (!committed) return { kind: "skipped" };
      const revision = llm.revision("extract_window");
      state.results = {
        extractionKey: extractionKey({
          chatKey: state.ref.chatKey,
          windowDigest: state.ref.digest,
          model: revision.model,
          promptRev: revision.promptRev,
        }),
        modelRev: revision.model,
        promptRev: revision.promptRev,
        memories: [],
        citations: [],
        supersessions: [],
        invalidations: [],
        calendar: [],
        replyability: [],
        suggestions: [],
        usage: [],
      };
      state.settled = true;
      return { kind: "ok" };
    },
  };
}
