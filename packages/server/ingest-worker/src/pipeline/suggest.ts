import type {
  GeneratedOptions,
  SuggestionCounts,
} from "@common/contracts/http/internal/commit";
import { MAX_COMMIT_SUGGESTIONS } from "@common/contracts/limits";
import type { Usage } from "@server/common/llm/result";
import { EMBED_TASK } from "@server/common/llm/tasks";
import type {
  ExtractionWindow,
  WindowMessage,
} from "@server/common/memory/extract";
import { encodeVector } from "@server/common/memory/vectors";
import { AppError } from "@server/common/platform/errors";
import {
  checkedOptions,
  SUGGESTION_TARGET_ID,
  suggestionInput,
  type ChatMessage,
} from "@server/common/suggest/generate";
import type { ApiClient } from "../adapters/api-client";
import type { ContextCalls } from "../context-calls";
import type { ContextScope } from "../context-tools";
import {
  SUGGEST_CONCURRENCY,
  SUGGEST_CONTEXT_CALLS,
  SUGGEST_CONTEXT_MESSAGES,
  SUGGEST_RECENT_BYTES,
  SUGGEST_REPLIES_BYTES,
  SUGGEST_SEARCH_ATTEMPTS,
  SUGGEST_TARGET_BYTES,
  SUGGEST_WINDOW_BUDGET_MS,
} from "../limits";
import type { ClaimedJob, Llm, PipelineStep, WindowState } from "../pipeline";
import { cutBytes, extractionWindow, resolveToolRefs } from "./extract-input";
import { addTaskUsage } from "./usage";
import { llmFailureCode, type LlmFailureCode } from "./llm-failure";

/** One target as the model reads it: its text, the messages before it and its replies. */
export type SuggestTarget = {
  sourceMessageId: string;
  text: string;
  recent: ChatMessage[];
  replies: string[];
};
export type Generation =
  | { kind: "ok"; options: GeneratedOptions; shortfall: number }
  /**
   * No options for the target: the model's output was unusable, access kept
   * changing, or the job's actor may no longer search its group.
   */
  | {
      kind: "skipped";
      code: "invalid_output" | "access_changed" | "not_authorized";
    }
  | { kind: "failed"; code: LlmFailureCode; retryable: boolean }
  | { kind: "lost" };
/** The device context tools of a job's socket, scoped to the streamed chat. */
export type TargetContext = { calls: ContextCalls; scope: ContextScope };
/** What one job's generation shares: its gateway, API, lease, tenant and usage total. */
export type GenerateRun = {
  llm: Llm;
  api: r<ApiClient>;
  job: r<ClaimedJob>;
  tenantId: string;
  signal: AbortSignal;
  /** Adds one call's usage to the attempt's totals as it returns, so a failure reports it. */
  addUsage: (task: string, model: string, usage: r<Usage>) => void;
  /**
   * A suggest job's context tools: its model call may ask the requesting
   * device for earlier messages. A window job answers from its window.
   */
  context?: TargetContext;
};

const TASK = "generate_suggestion";
const LIMITS = {
  targetBytes: SUGGEST_TARGET_BYTES,
  recentBytes: SUGGEST_RECENT_BYTES,
  repliesBytes: SUGGEST_REPLIES_BYTES,
};
// The owner's own messages, as the prompt names the person the options are written for.
const SELF_SENDER = "the user";
const UNNAMED_SENDER = "a participant";

/** One message before a target, named by its sender's display name. */
function chatMessage(
  window: r<ExtractionWindow>,
  message: r<WindowMessage>,
): ChatMessage {
  const sender = window.self.has(message.senderId)
    ? SELF_SENDER
    : window.names.get(message.senderId) || UNNAMED_SENDER;
  return { sender, time: message.sentAt, text: message.text };
}

/**
 * The window's flagged messages with text, newest first and at most
 * `maxTargets`, each with up to `SUGGEST_CONTEXT_MESSAGES` messages before it
 * and the window's explicit replies to it.
 */
export function windowTargets(
  window: r<ExtractionWindow>,
  flagged: ReadonlySet<string>,
  maxTargets: number,
): SuggestTarget[] {
  const replies = new Map<string, string[]>();
  for (const message of window.messages) {
    const parent = message.replyToMessageId;
    if (parent === undefined || message.text.trim() === "") continue;
    replies.set(parent, [...(replies.get(parent) ?? []), message.text]);
  }
  const targets: SuggestTarget[] = [];
  for (let index = window.messages.length - 1; index >= 0; index--) {
    if (targets.length >= maxTargets) break;
    const message = window.messages[index]!;
    if (!flagged.has(message.sourceMessageId) || message.text.trim() === "")
      continue;
    targets.push({
      sourceMessageId: message.sourceMessageId,
      text: message.text,
      recent: window.messages
        .slice(Math.max(0, index - SUGGEST_CONTEXT_MESSAGES), index)
        .filter((before) => before.text.trim() !== "")
        .map((before) => chatMessage(window, before)),
      replies: replies.get(message.sourceMessageId) ?? [],
    });
  }
  return targets;
}

/** The targets' query embeddings, one per target, from one gateway call. */
export async function targetVectors(
  run: r<GenerateRun>,
  targets: readonly r<SuggestTarget>[],
  idempotencyKey: string,
): Promise<
  | { kind: "ok"; vectors: Float32Array[] }
  | Extract<Generation, { kind: "failed" }>
> {
  const result = await run.llm.embed(
    targets.map((target) => cutBytes(target.text, EMBED_TASK.maxInputBytes)),
    { tenantId: run.tenantId, idempotencyKey, signal: run.signal },
  );
  run.addUsage("embed", run.llm.embedding.model, result.usage);
  return result.kind === "ok"
    ? { kind: "ok", vectors: result.value }
    : {
        kind: "failed",
        code: llmFailureCode(result.kind),
        retryable: result.retryable,
      };
}

/**
 * The context tools for one target's call (C32): what the job's budget has
 * left, at most `SUGGEST_CONTEXT_CALLS`, with the target's id resolved to its
 * source message id. The scope is the streamed chat's, never the model's.
 */
export function targetTools(
  context: r<TargetContext>,
  sourceMessageId: string,
) {
  const loop = context.calls.toolLoop(context.scope, SUGGEST_CONTEXT_CALLS);
  const refs = new Map([[SUGGESTION_TARGET_ID, { sourceMessageId }]]);
  return {
    ...loop,
    onToolCall: (
      call: r<{ name: string; arguments: unknown }>,
      signal: AbortSignal,
    ) =>
      loop.onToolCall(
        { name: call.name, arguments: resolveToolRefs(call.arguments, refs) },
        signal,
      ),
  };
}

/** The group's suggestion context for the vector, searched again when access changed meanwhile. */
async function search(run: r<GenerateRun>, vector: r<Float32Array>) {
  const { model, dims } = run.llm.embedding;
  for (let attempt = 1; attempt <= SUGGEST_SEARCH_ATTEMPTS; attempt++) {
    const found = await run.api.groupSearch(
      run.job.leaseGeneration,
      { model, dims, values: encodeVector(vector) },
      run.signal,
    );
    if (found.kind !== "access_changed") return found;
  }
  return { kind: "access_changed" as const };
}

/**
 * One target's options for the job's group (target §4.2): the group search
 * for its embedding (P3-05 context, with coverage and the access epoch it was
 * authorized under), then one `generate_suggestion` call, which in a suggest
 * job may ask the device for earlier messages. Valid options are kept in
 * order with the shortfall counted, never padded; none is `invalid_output`.
 */
export async function generateOptions(
  run: r<GenerateRun>,
  target: r<SuggestTarget>,
  vector: r<Float32Array>,
  idempotencyKey: string,
): Promise<Generation> {
  const found = await search(run, vector);
  if (found.kind === "lost") return found;
  if (found.kind !== "found") return { kind: "skipped", code: found.kind };
  const revision = run.llm.revision(TASK);
  const tools =
    run.context === undefined
      ? undefined
      : targetTools(run.context, target.sourceMessageId);
  const input = suggestionInput(
    {
      target: target.text,
      ...(tools === undefined ? {} : { targetId: SUGGESTION_TARGET_ID }),
      recent: target.recent,
      replies: target.replies,
      memories: found.memories.map((memory) => memory.memory),
    },
    LIMITS,
  );
  const result = await run.llm.callStructured(TASK, input, {
    tenantId: run.tenantId,
    idempotencyKey,
    signal: run.signal,
    ...(tools === undefined ? {} : { tools }),
  });
  run.addUsage(TASK, revision.model, result.usage);
  if (result.kind === "invalid_output" || result.kind === "refused")
    return { kind: "skipped", code: "invalid_output" };
  if (result.kind !== "ok")
    return {
      kind: "failed",
      code: llmFailureCode(result.kind),
      retryable: result.retryable,
    };
  const checked = checkedOptions(result.value);
  return {
    kind: "ok",
    shortfall: checked.shortfall,
    options: {
      modelRev: revision.model,
      promptRev: revision.promptRev,
      accessEpoch: found.accessEpoch,
      options: checked.options,
      coverage: found.coverage,
      dependencies: found.memories.map((memory) => ({
        ownerTenantId: memory.ownerTenantId,
        chatKey: memory.chatKey,
        memoryId: memory.id,
      })),
    },
  };
}

type WindowSuggestions = {
  suggestions: (GeneratedOptions & {
    sourceMessageId: string;
    groupId: string;
  })[];
  counts: SuggestionCounts;
  lost: boolean;
};

/** Generates the targets' options, `SUGGEST_CONCURRENCY` at once, starting none after the window's budget. */
async function generateAll(
  run: r<GenerateRun>,
  groupId: string,
  targets: readonly r<SuggestTarget>[],
  vectors: readonly r<Float32Array>[],
): Promise<WindowSuggestions> {
  const deadline = performance.now() + SUGGEST_WINDOW_BUDGET_MS;
  const out: WindowSuggestions = {
    suggestions: [],
    counts: { generated: 0, shortfall: 0, skipped: 0 },
    lost: false,
  };
  let next = 0;
  const lane = async () => {
    while (!out.lost && next < targets.length) {
      const index = next++;
      const target = targets[index]!;
      if (performance.now() > deadline) {
        out.counts.skipped++;
        continue;
      }
      const key = `${run.job.job.id}.${run.job.leaseGeneration}.suggest.${index}`;
      const result = await generateOptions(run, target, vectors[index]!, key);
      if (result.kind === "lost") out.lost = true;
      else if (result.kind !== "ok") out.counts.skipped++;
      else {
        out.counts.generated++;
        out.counts.shortfall += result.shortfall;
        out.suggestions.push({
          ...result.options,
          sourceMessageId: target.sourceMessageId,
          groupId,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: SUGGEST_CONCURRENCY }, lane));
  return out;
}

/**
 * Suggestion options inside a window job (target §4.2): for each target the
 * window flagged, newest first and at most `MAX_COMMIT_SUGGESTIONS`, options
 * for the job's funding group join the commit, whose control batch caches
 * them. Other groups, and targets this window skipped, get theirs on a read
 * miss. A model outage skips targets rather than failing the window, whose
 * memories matter more; every skip is counted. History and edit windows leave
 * all their targets to read misses.
 */
export function suggestionStep(llm: Llm, api: r<ApiClient>): PipelineStep {
  return {
    name: "suggest",
    async run(state: wr<WindowState>, signal) {
      const { job } = state;
      const results = state.results;
      const groupId = job.job.groupId;
      const tenantId = job.job.tenantId;
      if (
        job.job.kind !== "window" ||
        results === undefined ||
        results.replyability.length === 0 ||
        state.window === undefined ||
        groupId === undefined ||
        tenantId === null
      )
        return { kind: "skipped" };
      const run: GenerateRun = {
        llm,
        api,
        job,
        tenantId,
        signal,
        addUsage: (task, model, usage) => {
          state.usage = addTaskUsage(state.usage, task, model, usage);
        },
      };
      const flagged = new Set(
        results.replyability.map((t) => t.sourceMessageId),
      );
      const targets = windowTargets(
        extractionWindow(state.window, state.mediaText),
        flagged,
        MAX_COMMIT_SUGGESTIONS,
      );
      const skippedEarly = flagged.size - targets.length;
      const vectors =
        targets.length === 0
          ? ({ kind: "ok", vectors: [] } as const)
          : await targetVectors(
              run,
              targets,
              `${job.job.id}.${job.leaseGeneration}.suggest`,
            );
      const generated =
        vectors.kind === "ok"
          ? await generateAll(run, groupId, targets, vectors.vectors)
          : {
              suggestions: [],
              counts: { generated: 0, shortfall: 0, skipped: targets.length },
              lost: false,
            };
      if (generated.lost) return { kind: "lost" };
      state.results = {
        ...results,
        suggestions: generated.suggestions,
        suggestionCounts: {
          ...generated.counts,
          skipped: generated.counts.skipped + skippedEarly,
        },
      };
      return { kind: "ok" };
    },
  };
}
