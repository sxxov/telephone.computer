import type { SuggestionOption } from "../../../packages/client/messenger/src/features/suggestions/requests";

/** A suggested reply with the memories it was generated from; none by default. */
export function option(
  text: string,
  memories: readonly { ownerId: string; memoryId: string }[] = [],
  total: number = memories.length,
): SuggestionOption {
  return { text, sources: { total, memories } };
}
