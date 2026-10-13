/** A query key filter; `refetchType: "none"` only marks the query stale. */
type Filters = r<{
  queryKey: readonly unknown[];
  exact: boolean;
  refetchType?: "none";
}>;

/** The parts of TanStack's QueryClient that change events use. */
export interface ReadModelCache {
  getQueryData(queryKey: readonly unknown[]): unknown;
  setQueryData(
    queryKey: readonly unknown[],
    updater: (old: unknown) => unknown,
  ): unknown;
  invalidateQueries(filters: Filters): Promise<void>;
  getQueryCache(): {
    find(filters: Filters):
      | {
          readonly state: { readonly fetchStatus: string };
          readonly promise: Promise<unknown> | undefined;
        }
      | undefined;
  };
}

/**
 * Waits until the query has no read in flight. A page read started before an
 * update would otherwise write its stale copy of the pages over it, so the
 * caller updates synchronously after this resolves.
 */
export async function settle(
  cache: ReadModelCache,
  queryKey: readonly unknown[],
): Promise<void> {
  for (;;) {
    const query = cache.getQueryCache().find({ queryKey, exact: true });
    if (query?.state.fetchStatus !== "fetching" || query.promise === undefined)
      return;
    // Only the end of the read matters here; its outcome is the query's own.
    await query.promise.then(
      () => undefined,
      () => undefined,
    );
  }
}

type Lane = { tail: Promise<void>; waiting: Map<string, Set<string>> };
const lanes = new WeakMap<object, Map<string, Lane>>();

/**
 * Runs one query's refreshes one at a time, so an older read never lands
 * after a newer one. A job still waiting absorbs a repeat of itself: its
 * chat keys are merged and it runs once, reading the state it starts in.
 */
export function enqueue(
  cache: ReadModelCache,
  lane: string,
  job: string,
  chatKeys: readonly string[],
  run: (chatKeys: ReadonlySet<string>) => Promise<void>,
): Promise<void> {
  const byLane = lanes.get(cache) ?? new Map<string, Lane>();
  lanes.set(cache, byLane);
  const state: Lane = byLane.get(lane) ?? {
    tail: Promise.resolve(),
    waiting: new Map(),
  };
  byLane.set(lane, state);
  const waiting = state.waiting.get(job);
  if (waiting !== undefined) {
    for (const chatKey of chatKeys) waiting.add(chatKey);
    return state.tail;
  }
  const keys = new Set(chatKeys);
  state.waiting.set(job, keys);
  const next = (): Promise<void> => {
    state.waiting.delete(job);
    return run(keys);
  };
  // A failed job does not stop the ones queued after it.
  state.tail = state.tail.then(next, next);
  return state.tail;
}
