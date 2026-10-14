import type { PushData } from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import {
  FAILED_RETRY_AFTER_SECONDS,
  FORWARD_DEADLINE_MS,
  HTTP_DURATION_BUCKETS_SECONDS,
  IN_FLIGHT_RETRY_AFTER_SECONDS,
  STORE_WRITE_DEADLINE_MS,
} from "./limits";
import type { Senders, SendOutcome, Urgency } from "./sender";
import type {
  Delivery,
  EndpointRegistration,
  RelayQueries,
} from "./store/queries";
import { endpointDigest } from "./tokens";

/** One source push as received: its ciphertext stays in this request's memory only. */
export type SourcePush = {
  encoding?: "aes128gcm" | "aesgcm";
  cryptoKey?: string;
  encryption?: string;
  /** The ciphertext, base64url; empty for a push without payload. */
  body: string;
  bodyBytes: number;
  ttlSeconds: number;
  urgency: Urgency;
  topic?: string;
};

export type DeliverResult =
  | { kind: "unknown_endpoint" }
  | { kind: "revoked" }
  | { kind: "forwarded"; deliveryId: string }
  | { kind: "duplicate"; deliveryId: string }
  | { kind: "in_flight"; retryAfterSeconds: number }
  | { kind: "destination_invalid" }
  | { kind: "failed"; retryAfterSeconds: number };

type DeliveryQueries = Pick<
  RelayQueries,
  "byEndpoint" | "claim" | "markSent" | "release" | "revokeDestination"
>;
type Logger = ReturnType<typeof createLogger>;
type Registry = ReturnType<typeof createRegistry>;

/** The content-free identity of a push: equal only for a repeat of the same encrypted request. */
function messageDigest(push: r<SourcePush>): string {
  return digest("push_message.v1", [
    push.encoding ?? null,
    push.cryptoKey ?? null,
    push.encryption ?? null,
    push.body,
  ]);
}

function pushData(registration: string, push: r<SourcePush>): PushData {
  if (push.body === "" || push.encoding === undefined) return { registration };
  return {
    registration,
    encoding: push.encoding,
    body: push.body,
    ...(push.encoding === "aesgcm" && push.cryptoKey !== undefined
      ? { cryptoKey: push.cryptoKey }
      : {}),
    ...(push.encoding === "aesgcm" && push.encryption !== undefined
      ? { encryption: push.encryption }
      : {}),
  };
}

const writeSignal = () => AbortSignal.timeout(STORE_WRITE_DEADLINE_MS);

/**
 * Forwards source pushes to their registration's device. A push is claimed
 * by its digest before it is sent and marked sent after, so a repeat inside
 * the window is answered without a second notification; nothing about the
 * payload is written or logged.
 */
class PushDelivery {
  readonly #queries: r<DeliveryQueries>;
  readonly #senders: r<Senders>;
  readonly #clock: Clock;
  readonly #logger: r<Logger>;
  readonly #outcomes;
  readonly #durations;

  constructor(
    queries: r<DeliveryQueries>,
    senders: r<Senders>,
    clock: Clock,
    logger: r<Logger>,
    registry: r<Registry>,
  ) {
    this.#queries = queries;
    this.#senders = senders;
    this.#clock = clock;
    this.#logger = logger;
    this.#outcomes = registry.counter("push_deliveries_total", [
      "kind",
      "state",
    ]);
    this.#durations = registry.histogram(
      "push_forward_duration_seconds",
      HTTP_DURATION_BUCKETS_SECONDS,
      ["kind"],
    );
  }

  /** Delivers one source push received at the endpoint `endpointToken` names. */
  async deliver(
    endpointToken: string,
    push: r<SourcePush>,
    signal: AbortSignal,
  ): Promise<DeliverResult> {
    const registration = await this.#queries.byEndpoint(
      endpointDigest(endpointToken),
    );
    if (registration === undefined) return { kind: "unknown_endpoint" };
    if (registration.revoked) return { kind: "revoked" };
    // A push without payload has nothing to tell repeats apart, so each one is forwarded.
    if (push.body === "")
      return this.#forward(registration, push, undefined, 0);
    const delivery = {
      registrationId: registration.id,
      messageDigest: messageDigest(push),
    };
    const claim = await this.#queries.claim(
      delivery,
      this.#clock.now(),
      signal,
    );
    if (claim.kind === "claimed")
      return this.#forward(registration, push, delivery, claim.claimedAt);
    const platform = registration.destination.platform;
    this.#outcomes.inc(1, { kind: platform, state: claim.kind });
    this.#logger.info("push.repeated", { kind: platform, state: claim.kind });
    return claim.kind === "duplicate"
      ? { kind: "duplicate", deliveryId: delivery.messageDigest.slice(0, 32) }
      : { kind: "in_flight", retryAfterSeconds: IN_FLIGHT_RETRY_AFTER_SECONDS };
  }

  async #forward(
    registration: r<EndpointRegistration>,
    push: r<SourcePush>,
    delivery: r<Delivery> | undefined,
    claimedAt: number,
  ): Promise<DeliverResult> {
    const platform = registration.destination.platform;
    const sender = this.#senders[platform];
    const started = performance.now();
    let outcome: SendOutcome;
    try {
      // A registration whose platform this replica cannot send to fails like a platform outage.
      outcome =
        sender === undefined
          ? { kind: "failed", code: "platform_unavailable", status: 0 }
          : await sender.send(
              {
                destination: registration.destination,
                data: pushData(registration.id, push),
                wake: { registration: registration.id },
                ttlSeconds: push.ttlSeconds,
                urgency: push.urgency,
                ...(push.topic === undefined ? {} : { topic: push.topic }),
              },
              AbortSignal.timeout(FORWARD_DEADLINE_MS),
            );
    } catch (error) {
      if (delivery !== undefined) await this.#release(delivery, claimedAt);
      throw error;
    }
    const durationMs = performance.now() - started;
    this.#durations.observe(durationMs / 1000, { kind: platform });
    const result = await this.#settle(
      registration,
      delivery,
      claimedAt,
      outcome,
    );
    const state =
      outcome.kind !== "sent" ? result.kind : outcome.wake ? "wake" : "payload";
    this.#outcomes.inc(1, { kind: platform, state });
    this.#logger.info("push.forwarded", {
      kind: platform,
      state,
      bytes: push.bodyBytes,
      durationMs,
    });
    return result;
  }

  async #settle(
    registration: r<EndpointRegistration>,
    delivery: r<Delivery> | undefined,
    claimedAt: number,
    outcome: r<SendOutcome>,
  ): Promise<DeliverResult> {
    const platform = registration.destination.platform;
    switch (outcome.kind) {
      case "sent":
        if (delivery !== undefined)
          await this.#queries.markSent(
            delivery,
            claimedAt,
            this.#clock.now(),
            writeSignal(),
          );
        return {
          kind: "forwarded",
          deliveryId: (delivery?.messageDigest ?? "").slice(0, 32),
        };
      case "destination_invalid":
        await this.#queries.revokeDestination(
          registration.id,
          registration.destination,
          this.#clock.now(),
          writeSignal(),
        );
        this.#logger.warn("push.destination_invalid", {
          kind: platform,
          code: outcome.code,
        });
        return { kind: "destination_invalid" };
      case "failed":
        if (delivery !== undefined) await this.#release(delivery, claimedAt);
        this.#logger.error("push.forward_failed", {
          kind: platform,
          code: outcome.code,
          status: outcome.status,
        });
        return {
          kind: "failed",
          retryAfterSeconds: Math.ceil(
            (outcome.retryAfterMs ?? FAILED_RETRY_AFTER_SECONDS * 1000) / 1000,
          ),
        };
    }
  }

  async #release(delivery: r<Delivery>, claimedAt: number): Promise<void> {
    try {
      await this.#queries.release(delivery, claimedAt, writeSignal());
    } catch (error) {
      // The claim stays in flight until STALE_CLAIM_MS, after which the source's retry takes it over.
      this.#logger.error("push.release_failed", errorFields(error));
    }
  }
}

export function createDelivery(
  queries: r<DeliveryQueries>,
  senders: r<Senders>,
  clock: Clock,
  logger: r<Logger>,
  registry: r<Registry>,
) {
  const delivery = new PushDelivery(queries, senders, clock, logger, registry);
  return (endpointToken: string, push: r<SourcePush>, signal: AbortSignal) =>
    delivery.deliver(endpointToken, push, signal);
}
export type Deliver = ReturnType<typeof createDelivery>;
