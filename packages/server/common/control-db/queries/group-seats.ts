import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";

/**
 * Seats (BP-02, C134): a Space's plan caps its members, the owner included. The cap is the `seats` of the Space's
 * entitlement, never the store's or the catalogue's, so every funding source reads the same column. Nothing stores
 * how full a Space is: a downgrade keeps every member and only the checks below refuse people, so the Space
 * recovers by itself once members leave or are removed (or the plan is upgraded), and `overSeats` is read from the
 * rows as they are.
 */

/** The Space has fewer members than its plan has seats: one more person fits. */
export function seatsOpen(groupId: string): RawBuilder<boolean> {
  return sql<boolean>`((SELECT count(*) FROM group_members WHERE group_id = ${groupId})
    < (SELECT seats FROM entitlements WHERE group_id = ${groupId}))`;
}

/**
 * One more person fits, or `tenantId` is a member already and takes no further seat. It goes inside the statement
 * that adds the member, which the control database runs one write at a time, so two joins for the last seat
 * cannot both pass: the second reads the first's row.
 */
export function seatRoom(
  groupId: string,
  tenantId: string,
): RawBuilder<boolean> {
  return sql<boolean>`(EXISTS (SELECT 1 FROM group_members WHERE group_id = ${groupId} AND tenant_id = ${tenantId})
    OR ${seatsOpen(groupId)})`;
}

/** How many members the Space has beyond its seats, 0 within them; `groups` and `entitlements` are in the query. */
export const OVER_SEATS = sql<number>`CASE WHEN entitlements.seats IS NULL THEN 0
  ELSE max(0, (SELECT count(*) FROM group_members WHERE group_id = groups.id) - entitlements.seats) END`;

/** Whether the Space's members fill its seats now: the answer after a refused invite or link, which tells it from a stale epoch. */
export async function seatsFull(
  control: ControlDb,
  groupId: string,
): Promise<boolean> {
  const row = await control.db
    .selectNoFrom(seatsOpen(groupId).as("open"))
    .executeTakeFirstOrThrow();
  return Number(row.open) !== 1;
}
