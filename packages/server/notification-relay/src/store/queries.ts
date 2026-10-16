import type { PushDestination } from "@common/contracts/http/push";
import type { SourceNetwork } from "@common/contracts/source";
import { sql } from "kysely";
import type { RelayDb } from "./client";
import type { RelaySchema } from "./schema";

type RegistrationRow = RelaySchema["push_registrations"];
type NewRegistration = {
  id: string;
  endpointDigest: string;
  manageDigest: string;
  userId: string;
  deviceId: string;
  network: SourceNetwork;
  destination: PushDestination;
  now: number;
};
export type EndpointRegistration = {
  id: string;
  revoked: boolean;
  destination: PushDestination;
};
export type DoorbellRegistration = {
  id: string;
  destination: PushDestination;
};
export type ManagedRegistration = { manageDigest: string; revoked: boolean };
export type Delivery = { registrationId: string; messageDigest: string };
export type ClaimResult =
  | { kind: "claimed"; claimedAt: number }
  | { kind: "duplicate" }
  | { kind: "in_flight" };
export type DeliveryPolicy = {
  windowMs: number;
  staleClaimMs: number;
  perDestination: number;
  purgeLimit: number;
};

function destinationColumns(destination: r<PushDestination>) {
  return {
    platform: destination.platform,
    environment:
      destination.platform === "apns" ? destination.environment : null,
    destination: destination.token,
  };
}

function storedDestination(
  row: r<Pick<RegistrationRow, "platform" | "environment" | "destination">>,
): PushDestination {
  if (row.platform === "fcm")
    return { platform: "fcm", token: row.destination };
  if (row.environment === null)
    throw new TypeError("APNs registration without an environment");
  return {
    platform: "apns",
    environment: row.environment,
    token: row.destination,
  };
}

/**
 * Registration and delivery statements. Every write is one statement or one
 * batch; nothing here ever receives a push payload, only its digest.
 */
export class RelayQueries {
  readonly #store: RelayDb;
  readonly #policy: r<DeliveryPolicy>;

  constructor(store: RelayDb, policy: r<DeliveryPolicy>) {
    for (const value of Object.values(policy)) {
      if (!Number.isSafeInteger(value) || value <= 0)
        throw new RangeError(
          "Delivery policy values must be positive integers",
        );
    }
    if (policy.staleClaimMs >= policy.windowMs)
      throw new RangeError("Stale claims must expire inside the window");
    this.#store = store;
    this.#policy = policy;
  }

  /**
   * Creates a registration unless the API revoked its device (M4b): a push
   * capability minted before the revocation may still be unexpired. True
   * when it was created.
   */
  async create(
    input: r<NewRegistration>,
    signal: AbortSignal,
  ): Promise<boolean> {
    const columns = destinationColumns(input.destination);
    const insert =
      sql`INSERT INTO push_registrations (id, endpoint_digest, manage_digest, user_id, device_id,
        network, platform, environment, destination, created_at, updated_at, revoked_at, revoke_reason)
      SELECT ${input.id}, ${input.endpointDigest}, ${input.manageDigest}, ${input.userId}, ${input.deviceId},
        ${input.network}, ${columns.platform}, ${columns.environment}, ${columns.destination},
        ${input.now}, ${input.now}, NULL, NULL
      WHERE NOT EXISTS (SELECT 1 FROM revoked_devices
        WHERE user_id = ${input.userId} AND device_id = ${input.deviceId})
      RETURNING id`.compile(this.#store.db);
    const result = await this.#store.write(
      () => this.#store.run(insert),
      signal,
    );
    return result.rows.length === 1;
  }

  /**
   * Revokes every registration of a device the API revoked, in one batch
   * with their delivery records, and remembers the device so it cannot
   * register again. Purges a page of remembered devices older than
   * `retention.ms`. Returns how many registrations this call revoked.
   */
  async revokeDevice(
    device: r<{ userId: string; deviceId: string }>,
    now: number,
    retention: r<{ ms: number; purgeLimit: number }>,
    signal: AbortSignal,
  ): Promise<number> {
    const { userId, deviceId } = device;
    const statements = [
      sql`INSERT INTO revoked_devices (user_id, device_id, revoked_at)
        VALUES (${userId}, ${deviceId}, ${now})
        ON CONFLICT (user_id, device_id) DO NOTHING`.compile(this.#store.db),
      sql`DELETE FROM push_deliveries WHERE registration_id IN (
        SELECT id FROM push_registrations WHERE user_id = ${userId} AND device_id = ${deviceId})`.compile(
        this.#store.db,
      ),
      sql`UPDATE push_registrations SET revoked_at = ${now}, revoke_reason = 'device', updated_at = ${now}
        WHERE user_id = ${userId} AND device_id = ${deviceId} AND revoked_at IS NULL
        RETURNING id`.compile(this.#store.db),
      sql`DELETE FROM revoked_devices WHERE rowid IN (
        SELECT rowid FROM revoked_devices WHERE revoked_at <= ${now - retention.ms}
        ORDER BY revoked_at LIMIT ${retention.purgeLimit})`.compile(
        this.#store.db,
      ),
    ];
    const results = await this.#store.write(
      () => this.#store.batch(statements),
      signal,
    );
    return results[2]?.rows.length ?? 0;
  }

  async byEndpoint(
    endpointDigest: string,
  ): Promise<EndpointRegistration | undefined> {
    const row = await this.#store.db
      .selectFrom("push_registrations")
      .select(["id", "platform", "environment", "destination", "revoked_at"])
      .where("endpoint_digest", "=", endpointDigest)
      .executeTakeFirst();
    if (row === undefined) return undefined;
    return {
      id: row.id,
      revoked: row.revoked_at !== null,
      destination: storedDestination(row),
    };
  }

  /**
   * A user's active registrations on `platforms`, up to `limit`, for a
   * doorbell (M4d): through the device index, whose first column is the user.
   */
  async doorbellRegistrations(
    userId: string,
    platforms: readonly PushDestination["platform"][],
    limit: number,
  ): Promise<DoorbellRegistration[]> {
    if (platforms.length === 0) return [];
    const rows = await this.#store.db
      .selectFrom("push_registrations")
      .select(["id", "platform", "environment", "destination"])
      .where("user_id", "=", userId)
      .where("revoked_at", "is", null)
      .where("platform", "in", platforms)
      .orderBy("id")
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      destination: storedDestination(row),
    }));
  }

  async managed(id: string): Promise<ManagedRegistration | undefined> {
    const row = await this.#store.db
      .selectFrom("push_registrations")
      .select(["manage_digest", "revoked_at"])
      .where("id", "=", id)
      .executeTakeFirst();
    return row === undefined
      ? undefined
      : { manageDigest: row.manage_digest, revoked: row.revoked_at !== null };
  }

  /** Points an active registration at a new token; false when it is revoked. */
  async rotate(
    id: string,
    destination: r<PushDestination>,
    now: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    const update = this.#store.db
      .updateTable("push_registrations")
      .set({ ...destinationColumns(destination), updated_at: now })
      .where("id", "=", id)
      .where("revoked_at", "is", null)
      .returning("id");
    const result = await this.#store.write(
      () => this.#store.run(update),
      signal,
    );
    return result.rows.length === 1;
  }

  /** Revokes for the device; its delivery records go with it. Revoking twice changes nothing. */
  async revoke(id: string, now: number, signal: AbortSignal): Promise<void> {
    const db = this.#store.db;
    const statements = [
      db
        .updateTable("push_registrations")
        .set({ revoked_at: now, revoke_reason: "device", updated_at: now })
        .where("id", "=", id)
        .where("revoked_at", "is", null),
      db.deleteFrom("push_deliveries").where("registration_id", "=", id),
    ];
    await this.#store.write(() => this.#store.batch(statements), signal);
  }

  /**
   * Revokes after APNs or FCM rejected the token, unless the device rotated
   * it meanwhile. True when this call revoked it.
   */
  async revokeDestination(
    id: string,
    destination: r<PushDestination>,
    now: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    const db = this.#store.db;
    const columns = destinationColumns(destination);
    const statements = [
      db
        .updateTable("push_registrations")
        .set({
          revoked_at: now,
          revoke_reason: "destination_invalid",
          updated_at: now,
        })
        .where("id", "=", id)
        .where("platform", "=", columns.platform)
        .where("destination", "=", columns.destination)
        .where("revoked_at", "is", null)
        .returning("id"),
      db
        .deleteFrom("push_deliveries")
        .where("registration_id", "=", id)
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom("push_registrations")
              .select("id")
              .where("id", "=", id)
              .where("revoked_at", "is not", null),
          ),
        ),
    ];
    const results = await this.#store.write(
      () => this.#store.batch(statements),
      signal,
    );
    return results[0]?.rows.length === 1;
  }

  /**
   * Claims a push for its destination before it is sent: a new digest, an
   * expired record or an abandoned claim becomes this request's claim; a
   * record sent inside the window is a duplicate; a fresh unsent one is a
   * forward still in flight.
   */
  async claim(
    delivery: r<Delivery>,
    now: number,
    signal: AbortSignal,
  ): Promise<ClaimResult> {
    const { registrationId: id, messageDigest: digest } = delivery;
    const db = this.#store.db;
    const policy = this.#policy;
    const windowCutoff = now - policy.windowMs;
    const staleCutoff = now - policy.staleClaimMs;
    const statements = [
      // Purge a page of expired records, oldest first.
      sql`DELETE FROM push_deliveries WHERE rowid IN (
        SELECT rowid FROM push_deliveries WHERE claimed_at <= ${windowCutoff}
        ORDER BY claimed_at LIMIT ${policy.purgeLimit})`.compile(db),
      sql`INSERT INTO push_deliveries (registration_id, message_digest, claimed_at, sent_at)
        VALUES (${id}, ${digest}, ${now}, NULL)
        ON CONFLICT (registration_id, message_digest) DO UPDATE
          SET claimed_at = excluded.claimed_at, sent_at = NULL
          WHERE push_deliveries.claimed_at <= ${windowCutoff}
            OR (push_deliveries.sent_at IS NULL AND push_deliveries.claimed_at <= ${staleCutoff})
        RETURNING claimed_at`.compile(db),
      sql`SELECT sent_at FROM push_deliveries
        WHERE registration_id = ${id} AND message_digest = ${digest}`.compile(
        db,
      ),
      // Keep only the destination's newest records.
      sql`DELETE FROM push_deliveries WHERE registration_id = ${id} AND rowid NOT IN (
        SELECT rowid FROM push_deliveries WHERE registration_id = ${id}
        ORDER BY claimed_at DESC, rowid DESC LIMIT ${policy.perDestination})`.compile(
        db,
      ),
    ];
    const results = await this.#store.write(
      () => this.#store.batch(statements),
      signal,
    );
    if (results[1]?.rows.length === 1)
      return { kind: "claimed", claimedAt: now };
    const existing = results[2]?.rows[0];
    return existing !== undefined && existing.sent_at !== null
      ? { kind: "duplicate" }
      : { kind: "in_flight" };
  }

  async markSent(
    delivery: r<Delivery>,
    claimedAt: number,
    now: number,
    signal: AbortSignal,
  ): Promise<void> {
    const update = this.#store.db
      .updateTable("push_deliveries")
      .set({ sent_at: now })
      .where("registration_id", "=", delivery.registrationId)
      .where("message_digest", "=", delivery.messageDigest)
      .where("claimed_at", "=", claimedAt)
      .where("sent_at", "is", null);
    await this.#store.write(() => this.#store.run(update), signal);
  }

  /** Drops this request's claim after a failed forward, so the source's retry is sent. */
  async release(
    delivery: r<Delivery>,
    claimedAt: number,
    signal: AbortSignal,
  ): Promise<void> {
    const remove = this.#store.db
      .deleteFrom("push_deliveries")
      .where("registration_id", "=", delivery.registrationId)
      .where("message_digest", "=", delivery.messageDigest)
      .where("claimed_at", "=", claimedAt)
      .where("sent_at", "is", null);
    await this.#store.write(() => this.#store.run(remove), signal);
  }
}
