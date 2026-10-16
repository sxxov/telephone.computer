import type {
  DoorbellRung,
  PushDestination,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import {
  DOORBELL_REGISTRATION_LIMIT,
  FORWARD_DEADLINE_MS,
  STORE_WRITE_DEADLINE_MS,
} from "./limits";
import type { Platform, Senders } from "./sender";
import type { DoorbellRegistration, RelayQueries } from "./store/queries";

type DoorbellQueries = Pick<
  RelayQueries,
  "doorbellRegistrations" | "revokeDestination"
>;
type DoorbellOptions = {
  queries: DoorbellQueries;
  senders: Senders;
  /** Checks the API's word that a user's feed moved; returns the user. */
  verify: (authorization: string | undefined) => string | null;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  registry: ReturnType<typeof createRegistry>;
};
type Outcome = "sent" | "invalid" | "failed";

/**
 * Sends every device of a user a payload-free doorbell because the API says
 * the user's change feed moved (M4d, C120). One doorbell goes to each device
 * token, however many source networks it registered for; a token the platform
 * says reaches no device loses its registrations. Best effort: a failed
 * platform call is counted and logged with its code, never retried here.
 */
class Doorbells {
  readonly #options: r<DoorbellOptions>;
  readonly #outcomes;

  constructor(options: r<DoorbellOptions>) {
    this.#options = options;
    this.#outcomes = options.registry.counter("push_doorbells_total", [
      "kind",
      "state",
    ]);
  }

  async ring(
    authorization: string | undefined,
    signal: AbortSignal,
  ): Promise<DoorbellRung> {
    const { queries, senders, verify, logger } = this.#options;
    const userId = verify(authorization);
    if (userId === null) return { kind: "unauthenticated" };
    const platforms = (Object.keys(senders) as Platform[]).filter(
      (platform) => senders[platform]?.ring !== undefined,
    );
    const registrations = await queries.doorbellRegistrations(
      userId,
      platforms,
      DOORBELL_REGISTRATION_LIMIT,
    );
    if (registrations.length === DOORBELL_REGISTRATION_LIMIT)
      logger.warn("doorbell.truncated", { count: registrations.length });
    const devices = [...byToken(registrations).values()];
    const settled = await Promise.allSettled(
      devices.map((registrationsOfDevice) =>
        this.#send(registrationsOfDevice, signal),
      ),
    );
    let sent = 0;
    let failed = 0;
    settled.forEach((result, index) => {
      const platform = devices[index]![0]!.destination.platform;
      if (result.status === "rejected")
        logger.error("doorbell.send_failed", {
          ...errorFields(result.reason),
          kind: platform,
        });
      const outcome = result.status === "rejected" ? "failed" : result.value;
      this.#outcomes.inc(1, { kind: platform, state: outcome });
      if (outcome === "sent") sent += 1;
      if (outcome === "failed") failed += 1;
    });
    logger.info("doorbell.rung", { count: sent });
    return { kind: "rung", devices: sent, failed };
  }

  /** One doorbell to one device token; the registrations that share it are revoked if the platform rejects it. */
  async #send(
    registrations: readonly r<DoorbellRegistration>[],
    signal: AbortSignal,
  ): Promise<Outcome> {
    const { queries, senders, clock, logger } = this.#options;
    const destination = registrations[0]!.destination;
    const outcome = await senders[destination.platform]!.ring!(
      destination,
      AbortSignal.any([signal, AbortSignal.timeout(FORWARD_DEADLINE_MS)]),
    );
    if (outcome.kind === "sent") return "sent";
    if (outcome.kind === "failed") {
      logger.warn("doorbell.platform_failed", {
        kind: destination.platform,
        code: outcome.code,
        status: outcome.status,
      });
      return "failed";
    }
    for (const registration of registrations)
      await queries.revokeDestination(
        registration.id,
        destination,
        clock.now(),
        AbortSignal.timeout(STORE_WRITE_DEADLINE_MS),
      );
    logger.warn("doorbell.destination_invalid", {
      kind: destination.platform,
      code: outcome.code,
    });
    return "invalid";
  }
}

function tokenOf(destination: r<PushDestination>): string {
  return `${destination.platform}:${destination.token}`;
}

/** The registrations grouped by the device token they forward to, in order of first appearance. */
function byToken(
  registrations: readonly r<DoorbellRegistration>[],
): Map<string, r<DoorbellRegistration>[]> {
  const groups = new Map<string, r<DoorbellRegistration>[]>();
  for (const registration of registrations) {
    const key = tokenOf(registration.destination);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [registration]);
    else group.push(registration);
  }
  return groups;
}

export function createDoorbells(options: r<DoorbellOptions>) {
  return new Doorbells(options);
}
export type { Doorbells };
