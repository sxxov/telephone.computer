import type {
  AcquireUploadLockResult,
  RenewUploadLockResult,
  ReleaseUploadLockResult,
} from "@common/contracts/http/upload-locks";
import type { Clock } from "@server/common/platform/clock";
import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";

class UploadLockQueries {
  readonly #control: ControlDb;
  readonly #clock: Clock;
  readonly #ttlMs: number;

  constructor(control: ControlDb, clock: Clock, policy: r<{ ttlMs: number }>) {
    if (!Number.isSafeInteger(policy.ttlMs) || policy.ttlMs < 1)
      throw new RangeError("Upload lock TTL must be a positive safe integer");
    this.#control = control;
    this.#clock = clock;
    this.#ttlMs = policy.ttlMs;
  }

  #authority(
    userId: string,
    sessionId: string,
    deviceId: string | null,
    now: number,
  ) {
    const expiresAfter = new Date(now).toISOString();
    return sql`SELECT EXISTS (SELECT 1 FROM session
      WHERE id = ${sessionId} AND "userId" = ${userId} AND "expiresAt" > ${expiresAfter}) AS authenticated,
      EXISTS (SELECT 1 FROM session JOIN devices ON devices.id = session.device_id
        WHERE session.id = ${sessionId} AND session."userId" = ${userId} AND session."expiresAt" > ${expiresAfter}
          AND session.device_id = ${deviceId} AND devices.user_id = ${userId} AND devices.revoked_at IS NULL) AS registered`;
  }

  #scope(
    userId: string,
    sessionId: string,
    deviceId: string | null,
    chatKey: string,
    now: number,
  ) {
    return sql`SELECT authority.*,
      EXISTS (SELECT 1 FROM chats WHERE owner_tenant_id = ${userId} AND chat_key = ${chatKey}) AS known,
      EXISTS (SELECT 1 FROM group_assignments AS assignment
        JOIN groups ON groups.id = assignment.group_id
        JOIN entitlements ON entitlements.group_id = groups.id
        JOIN group_members ON group_members.group_id = groups.id
        WHERE assignment.owner_tenant_id = ${userId}
          AND (assignment.mode = 'select_all' OR assignment.chat_key = ${chatKey})
          AND group_members.tenant_id = ${userId} AND entitlements.active = 1 AND groups.status = 'active') AS eligible,
      (SELECT expires_at FROM upload_locks WHERE tenant_id = ${userId} AND chat_key = ${chatKey}) AS held_expiry
      FROM (${this.#authority(userId, sessionId, deviceId, now)}) AS authority`;
  }

  async #commit(mutation: RawBuilder<unknown>, scope: RawBuilder<unknown>) {
    const results = await this.#control.batch([mutation, scope]);
    const written = results[0]!.rows[0];
    const state = results[1]!.rows[0]!;
    return {
      written:
        written === undefined
          ? null
          : {
              generation: Number(written.generation),
              expiresAt: Number(written.expires_at),
            },
      authenticated: Boolean(state.authenticated),
      registered: Boolean(state.registered),
      known: Boolean(state.known),
      eligible: Boolean(state.eligible),
      heldExpiry: Number(state.held_expiry),
    };
  }

  #authorityFailure(state: r<{ authenticated: boolean; registered: boolean }>) {
    if (!state.authenticated) return { kind: "unauthenticated" as const };
    if (!state.registered)
      return { kind: "device_registration_required" as const };
    return null;
  }

  #eligibilityFailure(state: r<{ known: boolean; eligible: boolean }>) {
    if (!state.known) return { kind: "unknown_chat" as const };
    if (!state.eligible) return { kind: "not_entitled" as const };
    return null;
  }

  readonly acquire = (
    userId: string,
    sessionId: string,
    deviceId: string | null,
    chatKey: string,
    signal: AbortSignal,
  ): Promise<AcquireUploadLockResult> =>
    this.#control.withWriteRetry(async () => {
      const now = this.#clock.now();
      const scope = this.#scope(userId, sessionId, deviceId, chatKey, now);
      const result = await this.#commit(
        sql`WITH scope AS (${scope})
      INSERT INTO upload_locks (tenant_id, chat_key, device_id, generation, expires_at)
      SELECT ${userId}, ${chatKey}, ${deviceId}, 1, ${now + this.#ttlMs}
      WHERE EXISTS (SELECT 1 FROM scope WHERE authenticated AND registered AND known AND eligible)
      ON CONFLICT (tenant_id, chat_key) DO UPDATE SET device_id = excluded.device_id,
        generation = upload_locks.generation + 1, expires_at = excluded.expires_at
      WHERE upload_locks.expires_at <= ${now}
      RETURNING generation, expires_at`,
        scope,
      );
      if (result.written !== null)
        return { kind: "granted", ...result.written };
      return (
        this.#authorityFailure(result) ??
        this.#eligibilityFailure(result) ?? {
          kind: "chat_upload_locked",
          expiresAt: result.heldExpiry,
        }
      );
    }, signal);

  readonly renew = (
    userId: string,
    sessionId: string,
    deviceId: string | null,
    chatKey: string,
    generation: number,
    signal: AbortSignal,
  ): Promise<RenewUploadLockResult> =>
    this.#control.withWriteRetry(async () => {
      const now = this.#clock.now();
      const scope = this.#scope(userId, sessionId, deviceId, chatKey, now);
      const result = await this.#commit(
        sql`WITH scope AS (${scope}) UPDATE upload_locks
      SET expires_at = ${now + this.#ttlMs}
      WHERE tenant_id = ${userId} AND chat_key = ${chatKey} AND device_id = ${deviceId}
        AND generation = ${generation} AND expires_at > ${now}
        AND EXISTS (SELECT 1 FROM scope WHERE authenticated AND registered AND known AND eligible)
      RETURNING generation, expires_at`,
        scope,
      );
      if (result.written !== null)
        return { kind: "ok", expiresAt: result.written.expiresAt };
      return (
        this.#authorityFailure(result) ??
        this.#eligibilityFailure(result) ?? { kind: "lost" }
      );
    }, signal);

  readonly release = (
    userId: string,
    sessionId: string,
    deviceId: string | null,
    chatKey: string,
    generation: number,
    signal: AbortSignal,
  ): Promise<ReleaseUploadLockResult> =>
    this.#control.withWriteRetry(async () => {
      const now = this.#clock.now();
      const scope = this.#authority(userId, sessionId, deviceId, now);
      const result = await this.#commit(
        sql`WITH scope AS (${scope}) UPDATE upload_locks
      SET expires_at = ${now}
      WHERE tenant_id = ${userId} AND chat_key = ${chatKey} AND device_id = ${deviceId}
        AND generation = ${generation} AND expires_at > ${now}
        AND EXISTS (SELECT 1 FROM scope WHERE authenticated AND registered)
      RETURNING generation, expires_at`,
        scope,
      );
      return result.written !== null
        ? { kind: "ok" }
        : (this.#authorityFailure(result) ?? { kind: "lost" });
    }, signal);
}

export function createUploadLockQueries(
  control: ControlDb,
  clock: Clock,
  policy: r<{ ttlMs: number }>,
) {
  return new UploadLockQueries(control, clock, policy);
}
