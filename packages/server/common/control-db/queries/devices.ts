import type {
  PutSetupSummary,
  PutSetupSummaryResult,
} from "@common/contracts/http/device-setup";
import type {
  DevicesPage,
  ListDevicesResult,
  RegisterDevice,
  RegisterDeviceResult,
  RevokeDeviceResult,
} from "@common/contracts/http/devices";
import { SETUP_SUMMARY_MIN_INTERVAL_MS } from "@common/contracts/limits";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";
import { DEVICE_ACTIVE_TOUCH_MS } from "../limits";
import { CHANGED, changeStatements } from "./changes";

/** The device a session is bound to, and whether its last-active time is old enough to move (M13). */
export type ResolvedDevice = { deviceId: string; due: boolean };

export function createDeviceQueries(control: ControlDb, clock: Clock) {
  return {
    resolve: async (
      userId: string,
      sessionId: string,
    ): Promise<string | null> =>
      (await readBoundDevice(control, clock, userId, sessionId))?.deviceId ??
      null,
    /**
     * `resolve` for a request that is a sign the device is in use (M13): when
     * the device's last-active time is older than the touch window, it moves
     * to now. At most one write per window, however many requests come.
     */
    resolveActive: async (
      userId: string,
      sessionId: string,
      signal: AbortSignal,
    ): Promise<string | null> => {
      const device = await readBoundDevice(control, clock, userId, sessionId);
      if (device?.due === true)
        await touchDevice(control, clock, device.deviceId, signal);
      return device?.deviceId ?? null;
    },

    register: (
      userId: string,
      sessionId: string,
      input: r<RegisterDevice>,
      signal: AbortSignal,
    ): Promise<RegisterDeviceResult> =>
      registerDevice(control, clock, userId, sessionId, input, signal),
    list: (userId: string, current: string | null, page: r<DevicesPage>) =>
      listDevices(control, userId, current, page),
    revoke: (
      userId: string,
      deviceId: string,
      signal: AbortSignal,
    ): Promise<Exclude<RevokeDeviceResult, { kind: "unauthenticated" }>> =>
      revokeDevice(control, clock, userId, deviceId, signal),
    /** Keeps the device's setup summary for one network (FT-08, C131), each network at most once per `SETUP_SUMMARY_MIN_INTERVAL_MS`. */
    putSetupSummary: (
      userId: string,
      deviceId: string,
      summary: r<PutSetupSummary>,
      signal: AbortSignal,
    ): Promise<Exclude<PutSetupSummaryResult, { kind: "unauthenticated" }>> =>
      putSetupSummary(control, clock, userId, deviceId, summary, signal),
  };
}

/** The device a session is bound to, if the session is live and the device not revoked. */
async function readBoundDevice(
  control: ControlDb,
  clock: Clock,
  userId: string,
  sessionId: string,
): Promise<ResolvedDevice | null> {
  const now = clock.now();
  const row = await control.db
    .selectFrom("session")
    .innerJoin("devices", "devices.id", "session.device_id")
    .select(["devices.id", "devices.last_active_at"])
    .where("session.id", "=", sessionId)
    .where("session.userId", "=", userId)
    .where("session.expiresAt", ">", new Date(now).toISOString())
    .where("devices.user_id", "=", userId)
    .where("devices.revoked_at", "is", null)
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        deviceId: row.id,
        due: row.last_active_at <= now - DEVICE_ACTIVE_TOUCH_MS,
      };
}

/**
 * Moves a device's last-active time to now. It only ever moves forward, so
 * replicas touching at once agree, and a device revoked meanwhile stays as it
 * was.
 */
async function touchDevice(
  control: ControlDb,
  clock: Clock,
  deviceId: string,
  signal: AbortSignal,
): Promise<void> {
  const now = clock.now();
  await control.withWriteRetry(
    () =>
      control.run(
        sql`UPDATE devices SET last_active_at = ${now}
          WHERE id = ${deviceId} AND revoked_at IS NULL AND last_active_at < ${now}`,
      ),
    signal,
  );
}

/**
 * Replaces the device's setup summary for the summary's network, in one
 * statement that holds the rate bound: it changes the row only when that
 * network has never been written or its own `reportedAt` is at least the
 * minimum interval old, so replicas agree, a write only moves that network's
 * time forward, and a phone's connections (one per network) never contend.
 * The other networks' summaries stay. A refused write answers how long to
 * wait; a device that is gone or revoked answers that it must register again.
 */
async function putSetupSummary(
  control: ControlDb,
  clock: Clock,
  userId: string,
  deviceId: string,
  summary: r<PutSetupSummary>,
  signal: AbortSignal,
): Promise<Exclude<PutSetupSummaryResult, { kind: "unauthenticated" }>> {
  const entryPath = `$.${summary.network}`;
  const reportedPath = `${entryPath}.reportedAt`;
  return control.withWriteRetry(async () => {
    const now = clock.now();
    const entry = JSON.stringify({ reportedAt: now, facts: summary.facts });
    const results = await control.batch([
      sql`UPDATE devices
        SET setup_summary = json_set(coalesce(setup_summary, '{}'), ${entryPath}, json(${entry}))
        WHERE id = ${deviceId} AND user_id = ${userId} AND revoked_at IS NULL
          AND (json_extract(setup_summary, ${reportedPath}) IS NULL
            OR json_extract(setup_summary, ${reportedPath}) <= ${now - SETUP_SUMMARY_MIN_INTERVAL_MS})`,
      sql`SELECT revoked_at, json_extract(setup_summary, ${reportedPath}) AS reported_at FROM devices
        WHERE id = ${deviceId} AND user_id = ${userId}`,
    ]);
    if (results[0]!.rowsAffected > 0) return { kind: "stored" };
    const device = results[1]!.rows[0];
    if (device === undefined || device.revoked_at !== null)
      return { kind: "device_registration_required" };
    return {
      kind: "too_soon",
      retryAfterMs: Math.max(
        1,
        Number(device.reported_at) + SETUP_SUMMARY_MIN_INTERVAL_MS - now,
      ),
    };
  }, signal);
}

/** One page of the user's devices that are not revoked, oldest first (ids are UUIDv7). */
async function listDevices(
  control: ControlDb,
  userId: string,
  current: string | null,
  page: r<DevicesPage>,
): Promise<Extract<ListDevicesResult, { kind: "devices" }>> {
  let query = control.db
    .selectFrom("devices")
    .select(["id", "created_at", "model", "last_active_at"])
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .orderBy("id")
    .limit(page.limit + 1);
  if (page.after !== undefined) query = query.where("id", ">", page.after);
  const rows = await query.execute();
  const items = rows.slice(0, page.limit).map((row) => ({
    deviceId: row.id,
    createdAt: row.created_at,
    model: row.model,
    lastActiveAt: row.last_active_at,
    current: row.id === current,
  }));
  return {
    kind: "devices",
    items,
    next: rows.length > page.limit ? items.at(-1)!.deviceId : null,
  };
}

/**
 * Revokes one of the user's devices in one batch: it gets `revoked_at`, its
 * sessions end (so its next request answers as signed out), its upload locks
 * expire as a release would expire them (generations keep counting), its
 * unused stream tickets go, and the user's feed gets a `device_revoked`
 * entry exactly when the revocation happened (C120). A repeat changes
 * nothing.
 */
async function revokeDevice(
  control: ControlDb,
  clock: Clock,
  userId: string,
  deviceId: string,
  signal: AbortSignal,
): Promise<Exclude<RevokeDeviceResult, { kind: "unauthenticated" }>> {
  return control.withWriteRetry(async () => {
    const now = clock.now();
    const revoked = sql<boolean>`EXISTS (SELECT 1 FROM devices
      WHERE id = ${deviceId} AND user_id = ${userId} AND revoked_at IS NOT NULL)`;
    const results = await control.batch([
      sql`UPDATE devices SET revoked_at = ${now}
        WHERE id = ${deviceId} AND user_id = ${userId} AND revoked_at IS NULL`,
      ...changeStatements({
        kind: "device_revoked",
        recipients: sql`SELECT ${userId} AS user_id, ${deviceId} AS subject_id`,
        when: CHANGED,
        now,
      }),
      ...revocationEffects(userId, now, revoked, deviceId),
      sql`SELECT ${revoked} AS revoked`,
    ]);
    if (results[0]!.rowsAffected > 0) return { kind: "revoked" };
    return results.at(-1)!.rows[0]?.revoked
      ? { kind: "existing" }
      : { kind: "unknown_device" };
  }, signal);
}

/**
 * What a revocation ends once `revoked_at` is set, for one device or (without
 * `deviceId`) all of the user's: their sessions, so the next request answers
 * unauthenticated, their upload locks, which expire as a release would expire
 * them, and their unused stream tickets. `when` says the revocation happened.
 */
function revocationEffects(
  userId: string,
  now: number,
  when: RawBuilder<boolean>,
  deviceId?: string,
): RawBuilder<unknown>[] {
  const device =
    deviceId === undefined ? sql`` : sql`AND device_id = ${deviceId}`;
  const tickets =
    deviceId === undefined
      ? sql`device_id IN (SELECT id FROM devices WHERE user_id = ${userId})`
      : sql`device_id = ${deviceId}`;
  return [
    sql`DELETE FROM session WHERE "userId" = ${userId} ${device} AND ${when}`,
    sql`UPDATE upload_locks SET expires_at = ${now}
      WHERE tenant_id = ${userId} ${device} AND expires_at > ${now} AND ${when}`,
    sql`DELETE FROM stream_tickets WHERE ${tickets} AND used_at IS NULL AND ${when}`,
  ];
}

/**
 * Revokes every device of the user and ends all their sessions, in the
 * caller's batch, as account deletion does. No `device_revoked` entries are
 * written: the user's own feed is deleted with their account.
 */
export function revokeAllDevices(
  userId: string,
  now: number,
  when: RawBuilder<boolean>,
): RawBuilder<unknown>[] {
  return [
    sql`UPDATE devices SET revoked_at = ${now}
      WHERE user_id = ${userId} AND revoked_at IS NULL AND ${when}`,
    ...revocationEffects(userId, now, when),
  ];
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
  const model = input.model?.trim() ?? null;
  return control.withWriteRetry(async () => {
    const now = clock.now();
    const live = sql<boolean>`id = ${sessionId} AND "userId" = ${userId}
      AND "expiresAt" > ${new Date(now).toISOString()}`;
    const results = await control.batch([
      sql`INSERT INTO devices (id, user_id, installation_id, created_at, model, last_active_at)
        SELECT ${deviceId}, ${userId}, ${input.installationId}, ${now}, ${model}, ${now}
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
      // A confirm is a heartbeat: it moves the last-active time and keeps the model the app reports now.
      sql`UPDATE devices SET last_active_at = MAX(last_active_at, ${now}), model = COALESCE(${model}, model)
        WHERE user_id = ${userId} AND installation_id = ${input.installationId} AND revoked_at IS NULL
          AND EXISTS (SELECT 1 FROM session WHERE ${live})`,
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
