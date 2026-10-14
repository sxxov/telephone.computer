import type { ControlDb } from "../client";

/** A revoked device whose push registrations the notification relay has not revoked yet (M4b). */
export type PendingPushRevocation = { userId: string; deviceId: string };

/** Up to `limit` of them, oldest revocation first, through the partial index. */
export async function pendingPushRevocations(
  control: ControlDb,
  limit: number,
): Promise<PendingPushRevocation[]> {
  const rows = await control.db
    .selectFrom("devices")
    .select(["id", "user_id"])
    .where("revoked_at", "is not", null)
    .where("push_revoked_at", "is", null)
    .orderBy("revoked_at")
    .orderBy("id")
    .limit(limit)
    .execute();
  return rows.map((row) => ({ userId: row.user_id, deviceId: row.id }));
}

/** Records, in one statement, that the relay revoked these devices' registrations. */
export async function markPushRevoked(
  control: ControlDb,
  deviceIds: readonly string[],
  now: number,
  signal: AbortSignal,
): Promise<void> {
  if (deviceIds.length === 0) return;
  await control.withWriteRetry(
    () =>
      control.run(
        control.db
          .updateTable("devices")
          .set({ push_revoked_at: now })
          .where("id", "in", deviceIds)
          .where("revoked_at", "is not", null)
          .where("push_revoked_at", "is", null),
      ),
    signal,
  );
}
