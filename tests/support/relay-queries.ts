import type { PushDestination } from "@common/contracts/http/push";
import type {
  ClaimResult,
  Delivery,
  EndpointRegistration,
  ManagedRegistration,
  RelayQueries,
} from "@server/notification-relay/store/queries";

type Registration = {
  id: string;
  endpointDigest: string;
  manageDigest: string;
  userId: string;
  deviceId: string;
  destination: PushDestination;
  revoked: boolean;
};
type DeliveryRecord = { claimedAt: number; sentAt: number | null };
export type RecordedCall = { method: string; args: unknown[] };
type NewRegistration = Parameters<RelayQueries["create"]>[0];

const key = (delivery: r<Delivery>) =>
  `${delivery.registrationId}:${delivery.messageDigest}`;

/**
 * An in-memory stand-in for the relay's queries that records every call and
 * its arguments, so a test can show what would have been written.
 */
class RecordingQueries implements Pick<
  RelayQueries,
  | "create"
  | "managed"
  | "rotate"
  | "revoke"
  | "revokeDevice"
  | "byEndpoint"
  | "claim"
  | "markSent"
  | "release"
  | "revokeDestination"
> {
  readonly registrations = new Map<string, Registration>();
  readonly deliveries = new Map<string, DeliveryRecord>();
  readonly revokedDevices = new Set<string>();
  readonly calls: RecordedCall[] = [];
  readonly #windowMs: number;

  constructor(windowMs: number) {
    this.#windowMs = windowMs;
  }

  async create(input: r<NewRegistration>) {
    this.#record("create", input);
    if (this.revokedDevices.has(`${input.userId}:${input.deviceId}`))
      return false;
    this.registrations.set(input.id, {
      id: input.id,
      endpointDigest: input.endpointDigest,
      manageDigest: input.manageDigest,
      userId: input.userId,
      deviceId: input.deviceId,
      destination: { ...input.destination },
      revoked: false,
    });
    return true;
  }

  async revokeDevice(device: r<{ userId: string; deviceId: string }>) {
    this.#record("revokeDevice", device);
    this.revokedDevices.add(`${device.userId}:${device.deviceId}`);
    let revoked = 0;
    for (const found of this.registrations.values()) {
      if (
        found.userId !== device.userId ||
        found.deviceId !== device.deviceId ||
        found.revoked
      )
        continue;
      found.revoked = true;
      revoked += 1;
    }
    return revoked;
  }

  async managed(id: string): Promise<ManagedRegistration | undefined> {
    this.#record("managed", id);
    const found = this.registrations.get(id);
    return found === undefined
      ? undefined
      : { manageDigest: found.manageDigest, revoked: found.revoked };
  }

  async rotate(id: string, destination: r<PushDestination>) {
    this.#record("rotate", id, destination);
    const found = this.registrations.get(id);
    if (found === undefined || found.revoked) return false;
    found.destination = { ...destination };
    return true;
  }

  async revoke(id: string) {
    this.#record("revoke", id);
    const found = this.registrations.get(id);
    if (found !== undefined) found.revoked = true;
  }

  async byEndpoint(digest: string): Promise<EndpointRegistration | undefined> {
    this.#record("byEndpoint", digest);
    const found = [...this.registrations.values()].find(
      (entry) => entry.endpointDigest === digest,
    );
    return found === undefined
      ? undefined
      : {
          id: found.id,
          revoked: found.revoked,
          destination: found.destination,
        };
  }

  async claim(delivery: r<Delivery>, now: number): Promise<ClaimResult> {
    this.#record("claim", delivery, now);
    const existing = this.deliveries.get(key(delivery));
    if (existing === undefined || existing.claimedAt <= now - this.#windowMs) {
      this.deliveries.set(key(delivery), { claimedAt: now, sentAt: null });
      return { kind: "claimed", claimedAt: now };
    }
    return existing.sentAt === null
      ? { kind: "in_flight" }
      : { kind: "duplicate" };
  }

  async markSent(delivery: r<Delivery>, claimedAt: number, now: number) {
    this.#record("markSent", delivery, claimedAt, now);
    const existing = this.deliveries.get(key(delivery));
    if (existing?.claimedAt === claimedAt) existing.sentAt = now;
  }

  async release(delivery: r<Delivery>, claimedAt: number) {
    this.#record("release", delivery, claimedAt);
    if (this.deliveries.get(key(delivery))?.claimedAt === claimedAt)
      this.deliveries.delete(key(delivery));
  }

  async revokeDestination(id: string, destination: r<PushDestination>) {
    this.#record("revokeDestination", id, destination);
    const found = this.registrations.get(id);
    if (
      found === undefined ||
      found.revoked ||
      found.destination.token !== destination.token
    )
      return false;
    found.revoked = true;
    return true;
  }

  #record(method: string, ...args: readonly unknown[]) {
    this.calls.push({ method, args: [...args] });
  }
}

export function createRecordingQueries(windowMs: number) {
  const queries = new RecordingQueries(windowMs);
  return {
    queries,
    calls: queries.calls,
    registrations: queries.registrations,
    deliveries: queries.deliveries,
  };
}
