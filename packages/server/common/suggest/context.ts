import { renderMemory, UNKNOWN_SPEAKER } from "@server/common/memory/render";
import {
  searchGroupMemories,
  type GroupSearch,
  type GroupSearchContext,
  type GroupSearchResult,
} from "@server/common/memory/search-group";

// Suggestion context (C18, target §4.2, §6.2): the memories one
// `generate_suggestion` call reads for a target in one group. The owner's
// search of the target's own chat is combined with the group's search over
// every member's assigned chats; the merged hits are taken by score until the
// context's byte budget is spent, and each is quoted as attributed data
// through render.ts, so other members' text reaches the model only as
// evidence (P3-04).
//
// Speaker labels are roles relative to the target's chat. Stored speaker refs
// are per-chat sender digests, and linking them across chats or tenants would
// identify people across members, so a memory's speaker is named only by
// where it was stated. The memory text itself already names who said what,
// by the name the owner's device knew, as derived text committed on the
// owner's side (extract_window: "say who said, did or plans what").

/** The speaker of a memory stated in the target's own chat. */
const TARGET_CHAT_SPEAKER = "a participant in this chat";
/** The speaker of a memory stated in another chat: another member's, or another of the owner's. */
const OTHER_CHAT_SPEAKER = "a participant in another chat";

type ContextHit = {
  id: string;
  ownerTenantId: string;
  chatKey: string;
  content: string;
  speakerRef: string | null;
  sourceStartAt: string;
  score: number;
};
/** The target's chat: a chat of `ownerTenantId`'s, the member the context is built for. */
type TargetChat = { ownerTenantId: string; chatKey: string };
/** One memory of the context: where it lives (a cache entry depends on it) and its quoted element. */
type ContextMemory = {
  id: string;
  ownerTenantId: string;
  chatKey: string;
  score: number;
  memory: string;
};
type SuggestionContext = {
  /** Highest score first; their quoted elements fit the byte budget together. */
  memories: ContextMemory[];
  /** Found memories the byte budget left out. */
  omitted: number;
};

function speakerOf(hit: r<ContextHit>, target: r<TargetChat> | undefined) {
  if (hit.speakerRef === null) return UNKNOWN_SPEAKER;
  return target !== undefined &&
    hit.ownerTenantId === target.ownerTenantId &&
    hit.chatKey === target.chatKey
    ? TARGET_CHAT_SPEAKER
    : OTHER_CHAT_SPEAKER;
}

/** A memory's bytes in the task input's JSON: its JSON string and a separating comma. */
function inputBytes(memory: string): number {
  return Buffer.byteLength(JSON.stringify(memory), "utf8") + 1;
}

/**
 * The context of `hits`: each memory once, highest score first, quoted with
 * its role speaker label and its source time, taken while their quoted
 * elements fit `maxBytes` together. A memory too large for what is left is
 * skipped and counted, and smaller ones after it may still fit.
 */
function assembleSuggestionContext(
  hits: readonly r<ContextHit>[],
  target: r<TargetChat> | undefined,
  maxBytes: number,
): SuggestionContext {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
    throw new RangeError("The context byte budget must be a safe integer");
  const ordered = [...hits].sort(
    (a, b) =>
      b.score - a.score ||
      a.ownerTenantId.localeCompare(b.ownerTenantId) ||
      a.id.localeCompare(b.id),
  );
  const seen = new Set<string>();
  const context: SuggestionContext = { memories: [], omitted: 0 };
  let left = maxBytes;
  for (const hit of ordered) {
    const key = `${hit.ownerTenantId}:${hit.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const memory = renderMemory({
      speaker: speakerOf(hit, target),
      time: hit.sourceStartAt,
      text: hit.content,
    });
    const bytes = inputBytes(memory);
    if (bytes > left) {
      context.omitted++;
      continue;
    }
    left -= bytes;
    const { id, ownerTenantId, chatKey, score } = hit;
    context.memories.push({ id, ownerTenantId, chatKey, score, memory });
  }
  return context;
}

type SuggestionSearch = Omit<GroupSearch, "focus"> & {
  /** The target's chat, one of the actor's own; its memories are ranked on their own too. */
  targetChatKey?: string;
  /** The context's byte budget (`SUGGESTION_CONTEXT_BYTES`). */
  maxBytes: number;
};
type Found = Extract<GroupSearchResult, { kind: "found" }>;
type SuggestionSearchResult =
  | ({
      kind: "found";
      accessEpoch: number;
      coverage: Found["coverage"];
    } & SuggestionContext)
  | Exclude<GroupSearchResult, Found>;

/**
 * The suggestion context for a target in `groupId`: the group's search for
 * `actor`, focused on the target's chat when it is one the group shares,
 * assembled within `maxBytes`. Its coverage and access epoch are the group
 * search's, for the cache entry; an access change during the search answers
 * `access_changed` with no memories.
 */
export async function searchSuggestionContext(
  context: r<GroupSearchContext>,
  search: r<SuggestionSearch>,
): Promise<SuggestionSearchResult> {
  const { targetChatKey, maxBytes, ...group } = search;
  const found = await searchGroupMemories(context, {
    ...group,
    ...(targetChatKey === undefined ? {} : { focus: targetChatKey }),
  });
  if (found.kind !== "found") return found;
  const target =
    targetChatKey === undefined
      ? undefined
      : { ownerTenantId: search.actor, chatKey: targetChatKey };
  return {
    kind: "found",
    accessEpoch: found.accessEpoch,
    coverage: found.coverage,
    ...assembleSuggestionContext(found.hits, target, maxBytes),
  };
}
