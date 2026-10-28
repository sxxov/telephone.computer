import { fromJson, isAccountKey, keptQuery, toJson } from "./last-known-keys";
import type { LastKnownPersistence } from "./last-known-persistence";

/** The most rows a native group remembers: about a screen of placeholders, however long the list it read is. */
const MOST_ROWS = 8;
const QUERY = "q:";
const ROWS = "rows:";
const TALLY = "tally:";
const ACCOUNT_ENTRY = JSON.stringify(["account", "me"]);

/** What the store needs of TanStack's query client (so it can be tested without one). */
interface QueryCacheHost {
  setQueryData(
    key: readonly unknown[],
    data: unknown,
    options: r<{ updatedAt: number }>,
  ): unknown;
  getQueryCache(): {
    subscribe(
      listener: (
        event: r<{
          type: string;
          action?: { type: string };
          query?: { queryKey: readonly unknown[]; state: { data: unknown } };
        }>,
      ) => void,
    ): () => void;
  };
}

/**
 * What this phone last knew (C146, X1): the server's content-free answers (`keptQuery`) and how many rows each native
 * group last had. A cold start puts the answers into the query cache as stale data (`restore`), so a screen draws
 * them at once and the same read revalidates and updates it in place; `follow` keeps each new answer. It is read from
 * the local database when the app opens it (`open`); when the database cannot be read or written the session goes on
 * without it. Signing out, or another person signing in, removes the answers.
 */
export class LastKnownStore {
  readonly #entries = new Map<string, string>();
  #persistence: LastKnownPersistence | null = null;
  #version = "";
  #loaded = false;
  #owner: string | null = null;
  #report: (error: unknown) => void = () => undefined;

  /** Reads what this build kept. The store is loaded when this settles, whether or not the read worked. */
  async open(
    persistence: LastKnownPersistence,
    appVersion: string,
    report: (error: unknown) => void,
  ): Promise<void> {
    this.#persistence = persistence;
    this.#version = appVersion;
    this.#report = report;
    try {
      for (const row of await persistence.load(appVersion))
        if (!this.#entries.has(row.entry))
          this.#entries.set(row.entry, row.value);
    } catch (error: unknown) {
      report(error);
    }
    this.#owner = this.#keptOwner();
    this.#loaded = true;
  }

  /** Whose answers these are: the signed-in person the kept account entry names, or nobody. */
  #keptOwner(): string | null {
    const kept = this.#entries.get(QUERY + ACCOUNT_ENTRY);
    if (kept === undefined) return null;
    try {
      return (fromJson(kept) as { userId?: string }).userId ?? null;
    } catch (error: unknown) {
      this.#report(error);
      return null;
    }
  }

  /** Whether `open` has settled: the app draws nothing before it, behind the splash. */
  get loaded(): boolean {
    return this.#loaded;
  }

  /** Puts every kept answer into the cache as stale data, so the first screen that reads it draws it and revalidates. */
  restore(host: Pick<QueryCacheHost, "setQueryData">): void {
    for (const [entry, value] of this.#entries) {
      if (!entry.startsWith(QUERY)) continue;
      try {
        const key = JSON.parse(entry.slice(QUERY.length)) as unknown[];
        if (keptQuery(key))
          host.setQueryData(key, fromJson(value), { updatedAt: 0 });
      } catch (error: unknown) {
        this.#report(error);
      }
    }
  }

  /** Keeps each answer of a kept read as it lands; the account's answer decides whose they are. */
  follow(host: QueryCacheHost): () => void {
    return host.getQueryCache().subscribe((event) => {
      const query = event.query;
      if (
        event.type !== "updated" ||
        event.action?.type !== "success" ||
        query === undefined ||
        !keptQuery(query.queryKey)
      )
        return;
      const data = query.state.data;
      if (data === undefined) return;
      if (isAccountKey(query.queryKey) && !this.#account(data)) return;
      this.#keep(QUERY + JSON.stringify(query.queryKey), toJson(data));
    });
  }

  /**
   * The account answered. Someone else, or nobody, removes what the last person's reads kept; nobody is not kept (a
   * cold start would draw a signed-out page before the read answered). True when this is a signed-in answer to keep.
   */
  #account(data: unknown): boolean {
    const me = data as { kind?: string; userId?: string };
    const owner = me.kind === "signed_in" ? (me.userId ?? null) : null;
    if (owner !== this.#owner) {
      this.#owner = owner;
      this.forget();
    }
    return owner !== null;
  }

  /** Removes every kept answer and Space count (sign-out); the groups' row counts stay, they say nothing about a person. */
  forget(): void {
    for (const entry of [...this.#entries.keys()])
      if (entry.startsWith(QUERY) || entry.startsWith(TALLY))
        this.#entries.delete(entry);
    for (const prefix of [QUERY, TALLY])
      this.#persistence
        ?.removePrefix(prefix)
        .catch((error: unknown) => this.#report(error));
  }

  /** How many rows the group `name` last had, or `fallback` when it never answered. */
  rows(name: string, fallback: number): number {
    const kept = Number(this.#entries.get(ROWS + name));
    return Number.isInteger(kept) ? kept : fallback;
  }

  /** The group `name` answered with `count` rows. */
  setRows(name: string, count: number): void {
    this.#keep(ROWS + name, String(Math.min(Math.max(count, 0), MOST_ROWS)));
  }

  /** How many a list last had, and whether more were behind it ("4 members", "50+ members"); null when it never answered. */
  tally(name: string): { count: number; more: boolean } | null {
    const kept = this.#entries.get(TALLY + name);
    if (kept === undefined) return null;
    const count = Number.parseInt(kept, 10);
    return Number.isInteger(count) && count >= 0
      ? { count, more: kept.endsWith("+") }
      : null;
  }

  /** The list `name` answered with `count`, and `more` behind it. */
  setTally(name: string, tally: r<{ count: number; more: boolean }>): void {
    this.#keep(TALLY + name, `${String(tally.count)}${tally.more ? "+" : ""}`);
  }

  #keep(entry: string, value: string): void {
    if (this.#entries.get(entry) === value) return;
    this.#entries.set(entry, value);
    this.#persistence
      ?.save(entry, value, this.#version)
      .catch((error: unknown) => this.#report(error));
  }
}
