import type { TaskInputs } from "@server/common/llm/tasks";
import {
  suggestionInput,
  type ChatMessage,
  type SuggestionInputLimits,
} from "./generate";

// One refine_suggestion call per press of the magic wand (P3-07, target
// §4.2): the user's composer draft and instruction, with the target, the
// chat's messages before it and the group's suggestion context bounded as a
// suggestion's are.

/**
 * The reply language a worker asks a refinement for: the draft's own, or the
 * target's when the draft is empty. The prompt lets the instruction ask for
 * another.
 */
export const REFINE_REPLY_LANGUAGE =
  "the language of the draft, or of the target message when the draft is empty";

export type RefineParts = {
  target: string;
  /** The messages before the target, oldest first; the nearest are kept first. */
  recent: readonly ChatMessage[];
  /** The suggestion context's quoted memories, as the group search returned them. */
  memories: readonly string[];
  /** The composer draft and the instruction, as the draft frame bounds them. */
  draft: string;
  instruction: string;
};

/**
 * The call's input: the target cut to its bound and the nearest messages
 * before it within theirs, as for a suggestion, then the draft and the
 * instruction whole (the draft frame already bounds them).
 */
export function refineInput(
  parts: r<RefineParts>,
  limits: r<Omit<SuggestionInputLimits, "repliesBytes">>,
): TaskInputs["refine_suggestion"] {
  const context = suggestionInput(
    {
      target: parts.target,
      recent: parts.recent,
      replies: [],
      memories: parts.memories,
    },
    { ...limits, repliesBytes: 0 },
  );
  return {
    replyLanguage: REFINE_REPLY_LANGUAGE,
    target: context.target,
    ...(context.recentMessages === undefined
      ? {}
      : { recentMessages: context.recentMessages }),
    draft: parts.draft,
    instruction: parts.instruction,
    memories: context.memories,
  };
}
