import { useSyncExternalStore } from "react";
import { RECENT_SEARCHES_MAX } from "../../limits";

const NONE: readonly string[] = [];

/**
 * The searches made in this session, newest first, by where they were made:
 * across every chat, or in one chat. They are view state, kept while the app
 * runs and gone when it closes; nothing a person searched for is written
 * down on the phone or sent anywhere.
 */
class RecentSearches {
  readonly #byScope = new Map<string, readonly string[]>();
  readonly #listeners = new Set<() => void>();

  /** The searches of one scope; the same array until one is added to it. */
  get(scope: string): readonly string[] {
    return this.#byScope.get(scope) ?? NONE;
  }

  /** Records a search as the newest of its scope; a repeat moves to the front. */
  add(scope: string, text: string): void {
    const query = text.trim();
    if (query === "") return;
    const kept = this.get(scope).filter(
      (earlier: string) => earlier.toLowerCase() !== query.toLowerCase(),
    );
    this.#byScope.set(scope, [query, ...kept].slice(0, RECENT_SEARCHES_MAX));
    for (const listener of this.#listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}

/** The app's recent searches. */
export const recentSearches = new RecentSearches();

/** Where recent searches are kept for a search of one chat, or of every chat. */
export function recentScope(chatKey: string | null): string {
  return chatKey ?? "all";
}

/** The recent searches of a scope, redrawn when one is added. */
export function useRecentSearches(scope: string): readonly string[] {
  return useSyncExternalStore(
    (listener: () => void) => recentSearches.subscribe(listener),
    () => recentSearches.get(scope),
  );
}
