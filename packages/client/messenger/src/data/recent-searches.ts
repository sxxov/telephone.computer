import { NATIVE_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { RECENT_SEARCHES_MAX } from "../limits";
import type { RecentSearchPersistence } from "./recent-search-persistence";

const NONE: readonly string[] = [];

/**
 * The searches a person made, newest first, by where they were made: across
 * every chat, or in one chat (M13). They are kept on this phone, in the local
 * database once the app has opened it (`attach`), and read from it the first
 * time a scope is asked for; until then, and when the database cannot be
 * written, they are the session's alone. Nothing a person searched for leaves
 * the phone.
 */
class RecentSearches {
  readonly #byScope = new Map<string, readonly string[]>();
  readonly #requested = new Set<string>();
  readonly #listeners = new Set<() => void>();
  readonly #now: () => number;
  #persistence: RecentSearchPersistence | null = null;
  #report: (error: unknown) => void = () => undefined;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /**
   * Starts keeping searches in `persistence`. Screens already showing a scope
   * read its saved searches now; `report` hears a read or write that failed,
   * and the session's searches go on without it.
   */
  attach(
    persistence: RecentSearchPersistence,
    report: (error: unknown) => void,
  ): void {
    this.#persistence = persistence;
    this.#report = report;
    this.#notify();
  }

  /** The searches of one scope; the same array until one is added to it or the scope's saved ones arrive. */
  get(scope: string): readonly string[] {
    this.#load(scope);
    return this.#byScope.get(scope) ?? NONE;
  }

  /** Records a search as the newest of its scope; a repeat moves to the front. */
  add(scope: string, text: string): void {
    const query = text.trim().slice(0, NATIVE_SEARCH_QUERY_MAX_LENGTH);
    if (query === "") return;
    this.#byScope.set(scope, withFirst(query, this.get(scope)));
    this.#notify();
    this.#persistence
      ?.save(scope, query, this.#now(), RECENT_SEARCHES_MAX)
      .catch((error: unknown) => this.#report(error));
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  // Reads a scope's saved searches once; those added meanwhile stay in front.
  #load(scope: string): void {
    if (this.#persistence === null || this.#requested.has(scope)) return;
    this.#requested.add(scope);
    this.#persistence
      .load(scope, RECENT_SEARCHES_MAX)
      .then((saved: readonly string[]) => {
        const added = this.#byScope.get(scope) ?? NONE;
        const merged = [
          ...added,
          ...saved.filter(
            (query: string) =>
              !added.some((known: string) => same(known, query)),
          ),
        ].slice(0, RECENT_SEARCHES_MAX);
        if (merged.length === added.length) return;
        this.#byScope.set(scope, merged);
        this.#notify();
      })
      .catch((error: unknown) => this.#report(error));
  }
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** `query` in front of `earlier`, without its repeats, at most the newest few. */
function withFirst(
  query: string,
  earlier: readonly string[],
): readonly string[] {
  return [
    query,
    ...earlier.filter((known: string) => !same(known, query)),
  ].slice(0, RECENT_SEARCHES_MAX);
}

/** The app's recent searches. */
export const recentSearches = new RecentSearches();
