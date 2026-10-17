import type { StoreSnapshot } from "@server/common/control-db/queries/store-subscriptions";
import { createStoreSubscriptionQueries } from "@server/common/control-db/queries/store-subscriptions";
import { makeGroupsFixture } from "./groups-fixture";

export const DAY_MS = 24 * 60 * 60 * 1000;
/** The fixture's recovery period (C38, C49). */
export const RECOVERY_MS = 30 * DAY_MS;
export const SIGNAL = new AbortController().signal;

/** A store snapshot for a user's subscription; every field is overridable. */
export function snapshotOf(
  tenantId: string,
  overrides: Partial<StoreSnapshot> = {},
): StoreSnapshot {
  const accessUntil = overrides.accessUntil ?? 1000 + 30 * DAY_MS;
  return {
    store: "app_store",
    storeRef: "original-1",
    tenantId,
    productId: "space1.personal",
    plan: "personal",
    slot: 1,
    state: "active",
    accessUntil,
    // A monthly period that ends with the access, unless a test sets one.
    periodStart: accessUntil - 30 * DAY_MS,
    periodEnd: accessUntil,
    eventAt: 1000,
    replaces: null,
    pendingPlan: null,
    ...overrides,
  };
}

/** Users and a manual clock (at 1000) with the group and store subscription queries over one control DB. */
export async function makeStoreFixture(users = 3) {
  const fixture = await makeGroupsFixture(users);
  const store = createStoreSubscriptionQueries(fixture.control, fixture.clock, {
    recoveryMs: RECOVERY_MS,
    requiredSchemaVersion: 1,
  });
  const owner = fixture.users[0]!.userId;
  /** The state of a Space as the access checks read it. */
  async function spaceOf(groupId: string) {
    const row = await fixture.control.db
      .selectFrom("groups")
      .innerJoin("entitlements", "entitlements.group_id", "groups.id")
      .select([
        "groups.status",
        "groups.access_epoch",
        "groups.recovery_until",
        "groups.deleted_at",
        "entitlements.active",
      ])
      .where("groups.id", "=", groupId)
      .executeTakeFirstOrThrow();
    return {
      status: row.status,
      epoch: row.access_epoch,
      recoveryUntil: row.recovery_until,
      deleted: row.deleted_at !== null,
      active: row.active,
    };
  }
  /** Buys a subscription and creates its Space: the app's two steps. */
  async function subscribeAndCreate(
    snapshot: StoreSnapshot = snapshotOf(owner),
    operationId = "create-store-space",
  ) {
    const applied = await store.apply(
      snapshot,
      { eventId: null, groupId: null },
      SIGNAL,
    );
    const created = await fixture.groups.create(
      snapshot.tenantId,
      { operationId, name: "Store Space" },
      SIGNAL,
    );
    if (created.kind !== "created") throw new Error(created.kind);
    return { applied, groupId: created.groupId };
  }
  return { ...fixture, store, owner, spaceOf, subscribeAndCreate };
}
