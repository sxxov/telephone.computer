import type { ControlDb } from "@server/common/control-db/client";
import {
  markPushRevoked,
  pendingPushRevocations,
  type PendingPushRevocation,
} from "@server/common/control-db/queries/push-revocations";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { NotificationRelay } from "../adapters/notification-relay";

type PushRevocationOptions = {
  readonly db: ControlDb;
  readonly relay: NotificationRelay;
  readonly clock: Clock;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly ticks: EventTarget;
  readonly signal: AbortSignal;
  readonly logger: Readonly<ReturnType<typeof createLogger>>;
  /** Revoked devices one sweep sends to the relay. */
  readonly batchSize: number;
  /** How long this replica waits after a relay failure before it calls again. */
  readonly retryMs: number;
};

/**
 * Revokes the push registrations of devices the API revoked (P3-14, M4b).
 * Each sweep tick takes the oldest revoked devices the relay has not
 * confirmed, asks the relay to revoke each, and records the confirmed ones in
 * one write. The device row is the authority: after a crash, or with two
 * replicas, a device is at most sent twice, and the relay's revocation is
 * idempotent. After a failure this replica waits `retryMs`; that wait is a
 * cache, never a decision.
 */
class PushRevocations {
  readonly #options: PushRevocationOptions;
  readonly #revoked;
  #running: Promise<void> | undefined;
  #stopped = false;
  #retryAt = 0;
  readonly #tick = () => {
    void this.sweep();
  };

  constructor(options: PushRevocationOptions) {
    this.#options = options;
    this.#revoked = options.registry.counter("push_device_revocations_total", [
      "state",
    ]);
    for (const state of ["revoked", "failed"]) this.#revoked.inc(0, { state });
    options.ticks.addEventListener("tick", this.#tick);
    if (!options.signal.aborted) this.#tick();
  }

  sweep(): Promise<void> {
    if (this.#stopped || this.#options.signal.aborted) return Promise.resolve();
    if (this.#running !== undefined) return this.#running;
    this.#running = this.#revoke()
      .catch((error: unknown) => {
        this.#retryAt = this.#options.clock.now() + this.#options.retryMs;
        this.#options.logger.error(
          "push.revocation_sweep_failed",
          errorFields(error),
        );
      })
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  async #revoke(): Promise<void> {
    const { db, relay, clock, signal, logger } = this.#options;
    if (clock.now() < this.#retryAt) return;
    const pending = await pendingPushRevocations(db, this.#options.batchSize);
    if (pending.length === 0) return;
    const results = await Promise.allSettled(
      pending.map((device: r<PendingPushRevocation>) =>
        relay.revokeDevice(device.userId, device.deviceId, signal),
      ),
    );
    const confirmed: string[] = [];
    results.forEach((result, index) => {
      const deviceId = pending[index]!.deviceId;
      // The relay logs how many registrations each device had.
      if (result.status === "fulfilled") {
        confirmed.push(deviceId);
        return;
      }
      // The device stays pending; a later sweep sends it again.
      this.#retryAt = clock.now() + this.#options.retryMs;
      logger.error("push.relay_revocation_failed", {
        ...errorFields(result.reason),
        deviceId,
      });
    });
    await markPushRevoked(db, confirmed, clock.now(), signal);
    this.#revoked.inc(confirmed.length, { state: "revoked" });
    this.#revoked.inc(pending.length - confirmed.length, { state: "failed" });
    if (confirmed.length > 0)
      logger.info("push.devices_revoked", { count: confirmed.length });
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#options.ticks.removeEventListener("tick", this.#tick);
    await this.#running;
  }
}

export function startPushRevocations(options: PushRevocationOptions) {
  return new PushRevocations(options);
}
