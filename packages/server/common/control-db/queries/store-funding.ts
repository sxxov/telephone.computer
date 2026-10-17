import { sql, type RawBuilder } from "kysely";
import { changeStatements } from "./changes";
import { groupDeletionStatements } from "./group-deletion";

/** A column or value naming a group, put into a statement as written. */
type GroupRef = r<RawBuilder<unknown>>;
/** A statement that selects one column of group ids. */
type GroupIds = r<RawBuilder<unknown>>;

/**
 * Store subscriptions fund a Space (P3-19, C129): `store_subscriptions` rows are aliased `sub` in every
 * fragment. A subscription funds the Space it was bought for (`group_id`), or the Space that consumed the
 * grant it minted (`grant_id`). A Space with no such subscription is funded some other way (a pilot grant) and
 * these statements never touch it.
 */
export function funds(group: GroupRef) {
  return sql<boolean>`(sub.group_id = ${group} OR sub.grant_id IN (
    SELECT funding.id FROM pilot_grants AS funding WHERE funding.consumed_group_id = ${group}))`;
}

/** Paid access: the store reports the subscription active or in grace, and the paid period has not ended. */
export function usable(now: number) {
  return sql<boolean>`(sub.state IN ('active', 'grace') AND sub.access_until > ${now})`;
}

/** Some subscription funds the Space. */
function fundedBySubscription(group: GroupRef) {
  return sql<boolean>`EXISTS (SELECT 1 FROM store_subscriptions AS sub WHERE ${funds(group)})`;
}

/** A subscription with paid access funds the Space, other than the one `except` names (store and reference). */
export function fundedByUsable(
  group: GroupRef,
  now: number,
  except?: r<{ store: string; storeRef: string }>,
) {
  const other =
    except === undefined
      ? sql``
      : sql`AND NOT (sub.store = ${except.store} AND sub.store_ref = ${except.storeRef})`;
  return sql<boolean>`EXISTS (SELECT 1 FROM store_subscriptions AS sub
    WHERE ${funds(group)} AND ${usable(now)} ${other})`;
}

/**
 * The Space the subscription `alias` funds now: the live one it was bought for, or the live one that
 * consumed its grant. Deleted and expired Spaces fund nothing, so a subscription outlives its Space. At most
 * one is live: a subscription is bought for a Space only while it has none, and it mints a grant only then
 * too. (No ORDER BY: libSQL rejects an outer reference there.)
 */
export function liveGroupOf(alias: string) {
  const sub = sql.ref(alias);
  return sql`SELECT live.id FROM groups AS live
    WHERE live.deleted_at IS NULL
      AND (live.id = ${sub}.group_id
        OR live.id = (SELECT used.consumed_group_id FROM pilot_grants AS used WHERE used.id = ${sub}.grant_id))`;
}

/** The members of the groups `ids` selects: each gets a `group_entitlement` entry for its group (C120). */
function entitlementChange(ids: GroupIds, now: number) {
  return changeStatements({
    kind: "group_entitlement",
    recipients: sql`SELECT member.tenant_id AS user_id, member.group_id AS subject_id
      FROM group_members AS member WHERE member.group_id IN (${ids})`,
    when: sql<boolean>`1`,
    now,
  });
}

/**
 * Pauses the Spaces `groups` selects whose subscriptions no longer give paid access (C38): the entitlement
 * stops funding work, the access epoch advances so every cached result is dropped, and recovery runs until
 * 30 days after the paid access ended, not after the store learned of a cancellation (C49). Each member's
 * change feed learns of it (C120). A Space already paused, deleted or funded another way is left alone.
 */
export function pauseStatements(
  groups: GroupIds,
  now: number,
  recoveryMs: number,
): readonly RawBuilder<unknown>[] {
  const due = sql`SELECT lapsing.id FROM groups AS lapsing
    JOIN entitlements AS entitlement ON entitlement.group_id = lapsing.id
    WHERE lapsing.id IN (${groups}) AND entitlement.active = 1
      AND lapsing.status IN ('provisioning', 'active') AND lapsing.deleted_at IS NULL
      AND ${fundedBySubscription(sql`lapsing.id`)}
      AND NOT ${fundedByUsable(sql`lapsing.id`, now)}`;
  return [
    ...entitlementChange(due, now),
    sql`UPDATE groups SET status = 'paused', access_epoch = access_epoch + 1,
        recovery_until = (SELECT max(sub.access_until) FROM store_subscriptions AS sub
          WHERE ${funds(sql`groups.id`)}) + ${recoveryMs}
      WHERE id IN (${due})`,
    // The group update above ran first and now selects nothing, so this one names the paused groups.
    sql`UPDATE entitlements SET active = 0 WHERE active = 1 AND group_id IN (${groups})
      AND EXISTS (SELECT 1 FROM groups WHERE groups.id = entitlements.group_id AND groups.status = 'paused')`,
  ];
}

/**
 * Restores the paused Spaces `groups` selects that a subscription funds again before their recovery ended
 * (C38): the entitlement funds work again, and the Space is active, or provisioning while its owner's memory
 * database is not ready (that flow then activates it). Recovery and expiry meet in the control DB's single
 * writer: a Space whose recovery ended is never restored here, and the expiry sweep takes it.
 */
export function recoverStatements(
  groups: GroupIds,
  now: number,
  requiredSchemaVersion: number,
): readonly RawBuilder<unknown>[] {
  const due = sql`SELECT reviving.id FROM groups AS reviving
    WHERE reviving.id IN (${groups}) AND reviving.status = 'paused'
      AND reviving.recovery_until > ${now} AND reviving.deleted_at IS NULL
      AND ${fundedByUsable(sql`reviving.id`, now)}`;
  return [
    ...entitlementChange(due, now),
    sql`UPDATE entitlements SET active = 1, activated_at = ${now}
      WHERE active = 0 AND group_id IN (${due})`,
    sql`UPDATE groups SET access_epoch = access_epoch + 1, recovery_until = NULL,
        status = CASE WHEN EXISTS (SELECT 1 FROM tenants WHERE tenants.user_id = groups.owner_tenant_id
          AND tenants.state = 'ready' AND tenants.schema_version >= ${requiredSchemaVersion})
          THEN 'active' ELSE 'provisioning' END
      WHERE id IN (${due})`,
  ];
}

/**
 * Ends the recovery of up to `limit` paused Spaces whose 30 days passed with no subscription funding them
 * (C49): each is deleted like an owner's deletion, so disposal then removes its caches, assignments and
 * memberships in bounded batches and owner memories are never touched, and its status reads `expired`.
 * The last statement's `rowsAffected` is the number of Spaces expired.
 */
export function expireStatements(
  now: number,
  limit: number,
): readonly RawBuilder<unknown>[] {
  const due = sql`SELECT stale.id FROM groups AS stale
    WHERE stale.status = 'paused' AND stale.recovery_until <= ${now} AND stale.deleted_at IS NULL
      AND NOT ${fundedByUsable(sql`stale.id`, now)}
    ORDER BY stale.recovery_until, stale.id LIMIT ${limit}`;
  return [
    ...groupDeletionStatements(due, now),
    sql`UPDATE groups SET status = 'expired', recovery_until = NULL
      WHERE status = 'paused' AND deleted_at = ${now} AND recovery_until IS NOT NULL`,
  ];
}
