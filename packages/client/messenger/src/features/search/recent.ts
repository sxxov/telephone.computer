import { useSyncExternalStore } from "react";
import { recentSearches } from "../../data/recent-searches";

export { recentSearches };

/** Where recent searches are kept for a search of one chat, or of every chat. */
export function recentScope(chatKey: string | null): string {
  return chatKey ?? "all";
}

/** The recent searches of a scope, redrawn when one is added or the saved ones arrive. */
export function useRecentSearches(scope: string): readonly string[] {
  return useSyncExternalStore(
    (listener: () => void) => recentSearches.subscribe(listener),
    () => recentSearches.get(scope),
  );
}
