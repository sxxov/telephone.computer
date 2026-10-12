import type {
  RegisterDevice,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";

export function createDeviceQueries(control: ControlDb, clock: Clock) {
  return {
    resolve: async (
      userId: string,
      sessionId: string,
    ): Promise<string | null> => {
      const row = await control.db
        .selectFrom("session")
        .innerJoin("devices", "devices.id", "session.device_id")
        .select("devices.id")
        .where("session.id", "=", sessionId)
        .where("session.userId", "=", userId)
        .where("session.expiresAt", ">", new Date(clock.now()).toISOString())
        .where("devices.user_id", "=", userId)
        .where("devices.revoked_at", "is", null)
        .executeTakeFirst();
      return row?.id ?? null;
    },
    register: (
      userId: string,
      sessionId: string,
      input: r<RegisterDevice>,
      signal: AbortSignal,
    ): Promise<RegisterDeviceResult> =>
      registerDevice(control, clock, userId, sessionId, input, signal),
  };
}

async function registerDevice(
  control: ControlDb,
  clock: Clock,
  userId: string,
  sessionId: string,
  input: r<RegisterDevice>,
  signal: AbortSignal,
): Promise<RegisterDeviceResult> {
  const deviceId = uuidv7();
  return control.withWriteRetry(async () => {
    const now = clock.now();
    const live = sql<boolean>`id = ${sessionId} AND "userId" = ${userId}
      AND "expiresAt" > ${new Date(now).toISOString()}`;
    const results = await control.batch([
      sql`INSERT INTO devices (id, user_id, installation_id, created_at)
        SELECT ${deviceId}, ${userId}, ${input.installationId}, ${now}
        WHERE EXISTS (SELECT 1 FROM session WHERE ${live} AND device_id IS NULL)
          AND NOT EXISTS (SELECT 1 FROM devices WHERE user_id = ${userId} AND installation_id = ${input.installationId})
        ON CONFLICT (user_id, installation_id) DO NOTHING`,
      sql`UPDATE session SET device_id = (SELECT id FROM devices
          WHERE user_id = ${userId} AND installation_id = ${input.installationId} AND revoked_at IS NULL)
        WHERE ${live} AND device_id IS NULL
          AND EXISTS (SELECT 1 FROM devices WHERE user_id = ${userId}
            AND installation_id = ${input.installationId} AND revoked_at IS NULL)
        RETURNING device_id`,
      sql`SELECT EXISTS (SELECT 1 FROM session WHERE ${live}) AS authenticated,
        (SELECT device_id FROM session WHERE ${live}) AS device_id,
        EXISTS (SELECT 1 FROM session JOIN devices ON devices.id = session.device_id
          WHERE session.id = ${sessionId} AND session."userId" = ${userId}
            AND (devices.installation_id <> ${input.installationId} OR devices.user_id <> ${userId})) AS different,
        EXISTS (SELECT 1 FROM devices WHERE user_id = ${userId}
          AND installation_id = ${input.installationId} AND revoked_at IS NOT NULL) AS revoked,
        EXISTS (SELECT 1 FROM session JOIN devices ON devices.id = session.device_id
          WHERE session.id = ${sessionId} AND session."userId" = ${userId} AND devices.revoked_at IS NOT NULL) AS bound_revoked`,
    ]);
    const state = results[2]!.rows[0]!;
    if (!state.authenticated) return { kind: "unauthenticated" };
    if (state.different) return { kind: "session_bound_to_other_device" };
    if (state.revoked || state.bound_revoked) return { kind: "device_revoked" };
    if (typeof state.device_id !== "string") throw new AppError("conflict", {});
    return {
      kind: results[1]!.rows.length > 0 ? "registered" : "confirmed",
      deviceId: state.device_id,
    };
  }, signal);
}
