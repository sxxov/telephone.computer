import { useQuery } from "@tanstack/react-query";
import type { ReadyAccount } from "../groups/api";
import { chatMemoriesQuery } from "../memories/search-queries";
import { ownedTexts } from "./memory-marks";

/**
 * The text of the caller's own memories among these ids. They are found in
 * what Search reads for the chat: the memories that best match the message's
 * own text, and the chat's newest page. Both are cached under Search's keys,
 * which is where the Sources sheet finds a memory, so a memory shown is one
 * it can open. An id not found is another member's memory, whose text only
 * they can read.
 */
export function useOwnedTexts(
  account: ReadyAccount,
  chatKey: string,
  query: string,
  ids: readonly string[],
): ReadonlyMap<string, string> {
  const matching = useQuery({
    ...chatMemoriesQuery(account.api.client, account.userId, chatKey, query),
    enabled: query !== "",
  });
  const newest = useQuery(
    chatMemoriesQuery(account.api.client, account.userId, chatKey, ""),
  );
  return ownedTexts([...(matching.data ?? []), ...(newest.data ?? [])], ids);
}
