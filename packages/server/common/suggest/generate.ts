import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import type { SuggestionOptions } from "@server/common/llm/suggestions";
import type { TaskInputs } from "@server/common/llm/tasks";
import { cutText, jsonBytes } from "@server/common/memory/extract";
import { renderMessage } from "@server/common/memory/render";

// One generate_suggestion call per target (target §4.2, C104): the target,
// the chat's messages just before it, the replies it already has and the
// suggestion context, each within its own byte bound, so a request stays
// inside the task's bound however long the chat's messages are.

/**
 * The reply language a worker asks for: the options answer in the target's
 * own language, as the legacy suggestion request asked
 * (legacy/packages/control/src/ingest-reservations.ts).
 */
const REPLY_LANGUAGE = "the language of the target message";

/** One message of the target's chat, with its sender's display name and its time. */
export type ChatMessage = { sender: string; time: string; text: string };
export type SuggestionParts = {
  target: string;
  /** The messages before the target, oldest first; the nearest are kept first. */
  recent: readonly ChatMessage[];
  /** Replies the target already has (explicit reply links), oldest first. */
  replies: readonly string[];
  /** The suggestion context's quoted memories, as the group search returned them. */
  memories: readonly string[];
};
export type SuggestionInputLimits = {
  /** Request bytes of the target's text; longer text is cut. */
  targetBytes: number;
  /** Request bytes of the messages before the target together. */
  recentBytes: number;
  /** Request bytes of the observed replies together. */
  repliesBytes: number;
};

/** Items taken in order while their request bytes fit `maxBytes` together. */
function within(items: readonly string[], maxBytes: number): string[] {
  const kept: string[] = [];
  let left = maxBytes;
  for (const item of items) {
    // Each element adds its JSON string and a separating comma.
    const bytes = jsonBytes(item) + 1;
    if (bytes > left) break;
    left -= bytes;
    kept.push(item);
  }
  return kept;
}

/**
 * The call's input: the target cut to its bound, the nearest messages before
 * it rendered as quoted data within theirs (shown oldest first), and the
 * earliest observed replies within theirs.
 */
export function suggestionInput(
  parts: r<SuggestionParts>,
  limits: r<SuggestionInputLimits>,
): TaskInputs["generate_suggestion"] {
  const nearestFirst = parts.recent
    .map((message: r<ChatMessage>) => renderMessage(message))
    .reverse();
  const recent = within(nearestFirst, limits.recentBytes).reverse();
  return {
    replyLanguage: REPLY_LANGUAGE,
    target: cutText(parts.target, limits.targetBytes).text,
    ...(recent.length === 0 ? {} : { recentMessages: recent }),
    observedReplies: within(parts.replies, limits.repliesBytes),
    memories: [...parts.memories],
  };
}

/**
 * The options as the model returned them, already parsed (llm/suggestions:
 * blank, oversized and folded repeats dropped, order kept, never padded), with
 * how many short of `SUGGESTION_OPTIONS` they are.
 */
export function checkedOptions(output: r<SuggestionOptions>) {
  const options = output.options
    .slice(0, SUGGESTION_OPTIONS)
    .map((option) => ({ text: option.text }));
  return { options, shortfall: SUGGESTION_OPTIONS - options.length };
}
