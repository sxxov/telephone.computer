import type { ChangeKind } from "@common/contracts/http/changes";
import type { ApiClient } from "../../api/client";
import { routes } from "../../api/routes";

/** One feed entry as the API sends it: ids only, never what changed. */
type ChangeItem = {
  readonly kind: string;
  readonly groupId?: string;
  readonly deviceId?: string;
};

/** One read of the feed: a page of entries, or `reset` (refresh everything). */
export type FeedChange =
  | { readonly kind: "reset" }
  | { readonly kind: "changes"; readonly items: readonly r<ChangeItem>[] };

type QueryFilter = r<{
  queryKey?: readonly unknown[];
  predicate?: (query: r<{ queryKey: readonly unknown[] }>) => boolean;
}>;

/** The part of TanStack's QueryClient the appliers use. */
interface FeedCache {
  invalidateQueries(filters: QueryFilter): Promise<void>;
}

/** What the appliers act on for one signed-in account. */
type FeedTargets = {
  readonly client: ApiClient;
  readonly userId: string;
  /**
   * M3c's hint: every connection's sync service asks again, at once, about
   * the chats it parked because no paid group funded them.
   */
  readonly wake: () => void;
};

type Effects = {
  refreshAll: boolean;
  wake: boolean;
  groups: Set<string>;
  devices: boolean;
};

// Per group kind: whether it changes which chats the group funds, so chats
// the sync services parked as unfunded may sync now.
const groupKinds: Record<Exclude<ChangeKind, "device_revoked">, boolean> = {
  group_chats: true,
  group_entitlement: true,
  // A Space's monthly usage ran out or work became possible again (BP-03): chats parked for it ask again.
  group_usage: true,
  group_members: false,
};

function isGroupKind(kind: string): kind is keyof typeof groupKinds {
  return Object.hasOwn(groupKinds, kind);
}

/**
 * What one read asks of this phone. An entry of a kind this app does not
 * know, or one without the id its kind needs, reads as `reset` (C120).
 */
function effectsOf(change: r<FeedChange>): Effects {
  const effects: Effects = {
    refreshAll: change.kind === "reset",
    wake: false,
    groups: new Set(),
    devices: false,
  };
  if (change.kind === "reset") return effects;
  for (const item of change.items) {
    if (isGroupKind(item.kind) && item.groupId !== undefined) {
      effects.groups.add(item.groupId);
      effects.wake ||= groupKinds[item.kind];
    } else if (item.kind === "device_revoked") effects.devices = true;
    else effects.refreshAll = true;
  }
  return effects;
}

// Server data cached per account, under its user id: `[root, userId, …]`.
const accountRoots = new Set<unknown>(["groups", "memories", "suggestions"]);

function isServerQuery(key: readonly unknown[], userId: string): boolean {
  return (
    key[0] === "account" || (accountRoots.has(key[0]) && key[1] === userId)
  );
}

/** With any group named, the group list and every read scoped to one of them. */
function isGroupQuery(
  key: readonly unknown[],
  userId: string,
  groups: ReadonlySet<string>,
): boolean {
  if (groups.size === 0 || !accountRoots.has(key[0]) || key[1] !== userId)
    return false;
  if (key[0] === "groups" && key[2] === "list") return true;
  return key
    .slice(2)
    .some((part: unknown) => typeof part === "string" && groups.has(part));
}

/**
 * Asks the API whether this phone's session still stands. A revoked
 * device's session answers as signed out: the client then forgets the
 * session and tells the app, which shows sign-in and stops sync.
 */
async function sessionStands(client: ApiClient): Promise<boolean> {
  const result = await client.call(routes.me, undefined);
  return result.kind !== "unauthenticated";
}

/**
 * Acts on one read of the change feed (C120):
 * - a group's chats, entitlement or usage changed: the sync services' parked chats
 *   are asked about again (M3c's hint), and the group's reads are refreshed;
 * - a group's members changed: the group's reads are refreshed;
 * - a device was revoked: the API is asked whether this session still
 *   stands, which signs this phone out if it was the one; account reads
 *   are refreshed;
 * - `reset` or an unknown kind: all of the above, once, for every group.
 * It answers `signed_out` when this phone's session ended.
 */
export async function applyChange(
  cache: FeedCache,
  targets: FeedTargets,
  change: r<FeedChange>,
): Promise<"applied" | "signed_out"> {
  const effects = effectsOf(change);
  if (effects.devices && !(await sessionStands(targets.client)))
    return "signed_out";
  if (effects.wake || effects.refreshAll) targets.wake();
  if (effects.refreshAll)
    await cache.invalidateQueries({
      predicate: (query: r<{ queryKey: readonly unknown[] }>) =>
        isServerQuery(query.queryKey, targets.userId),
    });
  else if (effects.groups.size > 0 || effects.devices)
    await cache.invalidateQueries({
      predicate: (query: r<{ queryKey: readonly unknown[] }>) =>
        (effects.devices && query.queryKey[0] === "account") ||
        isGroupQuery(query.queryKey, targets.userId, effects.groups),
    });
  return "applied";
}
