import type { DraftFrame } from "@common/contracts/ws/refine";
import { EMBED_TASK } from "@server/common/llm/tasks";
import { encodeVector } from "@server/common/memory/vectors";
import { refineInput } from "@server/common/suggest/refine";
import {
  SUGGEST_RECENT_BYTES,
  SUGGEST_SEARCH_ATTEMPTS,
  SUGGEST_TARGET_BYTES,
} from "../limits";
import { cutBytes } from "./extract-input";
import type { GenerateRun, SuggestTarget } from "./suggest";
import { llmFailureCode, type LlmFailureCode } from "./llm-failure";

/** How one press of the wand ended. */
export type Refinement =
  | { kind: "ok"; text: string }
  /**
   * No revision: the model's output was unusable, access kept changing, or
   * the job's actor may no longer search its group.
   */
  | {
      kind: "skipped";
      code: "invalid_output" | "access_changed" | "not_authorized";
    }
  | { kind: "failed"; code: LlmFailureCode; retryable: boolean }
  | { kind: "lost" };

const TASK = "refine_suggestion";
// The target and the messages before it are bounded as a suggestion's are.
const LIMITS = {
  targetBytes: SUGGEST_TARGET_BYTES,
  recentBytes: SUGGEST_RECENT_BYTES,
};

/** The group's suggestion context for the query, searched again when access changed meanwhile. */
async function groupContext(run: r<GenerateRun>, vector: r<Float32Array>) {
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
 * One press of the magic wand (target §4.2): the target and the draft are
 * embedded together as the query, so memories about what the reply says rank
 * beside those about the target; the group's suggestion context for it is
 * searched as the job's actor (P3-05); then one `refine_suggestion` call
 * revises the draft. Nothing is cached or committed: the text goes to the
 * requesting device only, and the job's usage to its completion.
 */
export async function refineDraft(
  run: r<GenerateRun>,
  target: r<SuggestTarget>,
  draft: r<DraftFrame>,
  idempotencyKey: string,
): Promise<Refinement> {
  const query = cutBytes(
    `${target.text}\n${draft.text}`,
    EMBED_TASK.maxInputBytes,
  );
  const embedded = await run.llm.embed([query], {
    tenantId: run.tenantId,
    idempotencyKey: `${idempotencyKey}.embed`,
    signal: run.signal,
  });
  run.addUsage("embed", run.llm.embedding.model, embedded.usage);
  if (embedded.kind !== "ok")
    return {
      kind: "failed",
      code: llmFailureCode(embedded.kind),
      retryable: embedded.retryable,
    };
  const found = await groupContext(run, embedded.value[0]!);
  if (found.kind === "lost") return found;
  if (found.kind !== "found") return { kind: "skipped", code: found.kind };
  const revision = run.llm.revision(TASK);
  const input = refineInput(
    {
      target: target.text,
      recent: target.recent,
      memories: found.memories.map((memory) => memory.memory),
      draft: draft.text,
      instruction: draft.instruction,
    },
    LIMITS,
  );
  const result = await run.llm.callStructured(TASK, input, {
    tenantId: run.tenantId,
    idempotencyKey,
    signal: run.signal,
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
  return { kind: "ok", text: result.value.text };
}
