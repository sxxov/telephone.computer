import type { ControlDb } from "@server/common/control-db/client";
import { cacheSuggestion } from "@server/common/control-db/queries/suggestion-cache";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";

/** The target a cached row of the tests answers: `index` names it. */
export function cachedTarget(index: number): string {
  return digest("target", index);
}

/** Caches options for one target of `groupId`, depending on the given owner memories. */
export async function cacheOptions(
  control: ControlDb,
  groupId: string,
  target: number,
  dependencies: readonly r<{
    ownerTenantId: string;
    chatKey: string;
    memoryId: string;
  }>[],
) {
  await control.batch(
    cacheSuggestion(control, {
      id: uuidv7(),
      groupId,
      targetKey: cachedTarget(target),
      modelRev: "fake-model",
      promptRev: "fake-prompt",
      accessEpoch: 0,
      options: JSON.stringify([{ text: `Reply ${target}` }]),
      coverage: JSON.stringify({
        owners: 1,
        ownersSearched: 1,
        timedOut: 0,
        truncated: false,
      }),
      createdAt: 1000,
      generation: uuidv7(),
      dependencies,
    }),
  );
}

/** The targets `groupId` still has cached options for, in target order of `targets`. */
export async function cachedTargets(
  control: ControlDb,
  groupId: string,
  targets: readonly number[],
): Promise<number[]> {
  const rows = await control.db
    .selectFrom("suggestion_cache")
    .select("target_key")
    .where("group_id", "=", groupId)
    .execute();
  const held = new Set(rows.map((row) => row.target_key));
  return targets.filter((target) => held.has(cachedTarget(target)));
}
