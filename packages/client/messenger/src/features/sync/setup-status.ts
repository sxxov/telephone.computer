import type { ReadSetupStatusResponse } from "@common/contracts/native/setup";
import type { SetupFact } from "@common/contracts/native/setup";
import { queryOptions } from "@tanstack/react-query";
import type { NativeBridge, ReadConnection } from "../../native/read-model";

/** One setup fact (native/setup.ts). */
export type { SetupFact };
export type SetupFactId = SetupFact["fact"];

/** The setup checklist as the app sees it (target §10, "Setup checklist"). */
export type SetupStatus = {
  /**
   * False until every open connection's checklist was read once (or the read
   * failed), and while no connector is open yet. `facts` is empty until then.
   */
  ready: boolean;
  /** The account's checklist: every fact once, in checklist order, by the union rule (`unionFacts`). */
  facts: readonly r<SetupFact>[];
  /** Each open connection's own checklist, for the facts that differ per chat app (`history_received`). */
  connections: readonly {
    connection: r<ReadConnection>;
    facts: readonly r<SetupFact>[];
  }[];
};

/**
 * How much a state asks of the person, most first. A fact somewhere done is
 * done, so `done` never competes (see `unionFacts`).
 */
const ACTIONABLE: Record<SetupFact["state"], number> = {
  needs_user: 0,
  failing: 1,
  working: 2,
  done: 3,
};

/** Whether `candidate` is the fact to show instead of `shown`. */
function moreActionable(candidate: r<SetupFact>, shown: r<SetupFact>): boolean {
  if (shown.state === "done") return false;
  if (candidate.state === "done") return true;
  if (candidate.state !== shown.state)
    return ACTIONABLE[candidate.state] < ACTIONABLE[shown.state];
  // Of two facts in the same state, the one already past its budget, then the older one.
  if (candidate.stuck !== shown.stuck) return candidate.stuck;
  return candidate.since < shown.since;
}

/**
 * The account's checklist from the checklist of each open connection: every
 * fact once, in checklist order (each connection answers in that order, so the
 * order of first appearance is it).
 *
 * The rule for an account fact: it is `done` when any connection reports it
 * `done` (one linked chat app, one registered device, one active Space is
 * enough); otherwise the state that asks the most of the person is shown:
 * `needs_user`, then `failing`, then `working`, and among equals the fact past
 * its budget, then the older one. Per-network detail (`history_received` of
 * each app) stays in each connection's own list.
 */
function unionFacts(
  reads: readonly (readonly r<SetupFact>[] | undefined)[],
): readonly r<SetupFact>[] {
  const shown = new Map<SetupFactId, r<SetupFact>>();
  for (const facts of reads)
    for (const fact of facts ?? []) {
      const current = shown.get(fact.fact);
      if (current === undefined || moreActionable(fact, current))
        shown.set(fact.fact, fact);
    }
  return [...shown.values()];
}

/** One fact of a checklist, by id; undefined when the checklist has none (not read yet). */
export function findFact(
  facts: readonly r<SetupFact>[],
  id: SetupFactId,
): r<SetupFact> | undefined {
  return facts.find((fact: r<SetupFact>) => fact.fact === id);
}

/** What a read of one connection's checklist is, as far as `setupStatusOf` needs. */
export type SetupRead = {
  readonly data: r<ReadSetupStatusResponse> | undefined;
  readonly isPending: boolean;
};

/**
 * The status from the open connections and the read of each, in the same
 * order. A read that failed has no facts but is settled, so a failing native
 * read shows an empty checklist, not an endless wait.
 */
export function setupStatusOf(
  connections: readonly r<ReadConnection>[],
  reads: readonly r<SetupRead>[],
): SetupStatus {
  const each = connections.map(
    (connection: r<ReadConnection>, index: number) => ({
      connection: {
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
      },
      facts: reads[index]?.data?.facts ?? [],
    }),
  );
  return {
    ready:
      connections.length > 0 &&
      reads.every((read: r<SetupRead>) => !read.isPending),
    facts: unionFacts(each.map((item) => item.facts)),
    connections: each,
  };
}

const setupKeys = {
  status: (connection: r<ReadConnection>) =>
    [
      "setup",
      connection.network,
      connection.connectionId,
      connection.generation,
    ] as const,
};

/** One connection's checklist; it stands until the service says a fact changed. */
export function setupStatusQuery(
  bridge: Pick<NativeBridge, "readSetupStatus">,
  connection: r<ReadConnection>,
) {
  return queryOptions({
    queryKey: setupKeys.status(connection),
    queryFn: () =>
      bridge.readSetupStatus({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
      }),
    staleTime: Infinity,
  });
}

/** The cache's part used to read a connection's checklist again. */
interface SetupCache {
  invalidateQueries(
    filters: r<{ queryKey: readonly unknown[] }>,
  ): Promise<void>;
}

/** A hint that a connection's checklist changed: it is read again. */
export function invalidateSetupStatus(
  cache: SetupCache,
  change: r<ReadConnection>,
): Promise<void> {
  return cache.invalidateQueries({ queryKey: setupKeys.status(change) });
}

/**
 * The facts past their budget that `seen` has not reported yet (and marks them
 * seen). A fact reports again only when it enters another state or reason,
 * which moves its `since`.
 */
export function newlyStuck(
  facts: readonly r<SetupFact>[],
  seen: wr<Set<string>>,
): r<SetupFact>[] {
  return facts.filter((fact: r<SetupFact>) => {
    if (!fact.stuck) return false;
    const key = `${fact.fact}/${fact.code ?? ""}/${fact.since}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
