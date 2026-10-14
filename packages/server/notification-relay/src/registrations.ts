import type {
  CreatePushRegistration,
  DeviceRegistrationsRevoked,
  PushRegistrationChanged,
  PushRegistrationCreated,
  RotatePushRegistration,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import type { VerifyCapability } from "./capability";
import {
  REGISTRATION_TOKEN_BYTES,
  REVOKED_DEVICE_PURGE_LIMIT,
  REVOKED_DEVICE_RETENTION_MS,
} from "./limits";
import type { Platform } from "./sender";
import type { RelayQueries } from "./store/queries";
import {
  bearer,
  endpointDigest,
  manageDigest,
  newToken,
  sameDigest,
} from "./tokens";

type RegistrationQueries = Pick<
  RelayQueries,
  "create" | "managed" | "rotate" | "revoke" | "revokeDevice"
>;
type RegistrationOptions = {
  queries: RegistrationQueries;
  verify: VerifyCapability;
  /** Checks the API's device revocations (M4b). */
  verifyRevocation: VerifyCapability;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  /** The HTTPS origin source pushes reach; endpoints are `<origin>/push/<token>`. */
  publicOrigin: string;
  /** The platforms this relay can send to. */
  platforms: ReadonlySet<Platform>;
};

/**
 * Device push registrations: create with a push capability from the API;
 * rotate the token or revoke with the registration's manage token.
 */
class PushRegistrations {
  readonly #options: r<RegistrationOptions>;

  constructor(options: r<RegistrationOptions>) {
    this.#options = options;
  }

  async create(
    authorization: string | undefined,
    input: r<CreatePushRegistration>,
    signal: AbortSignal,
  ): Promise<PushRegistrationCreated> {
    const options = this.#options;
    const holder = options.verify(authorization);
    if (holder === null) return { kind: "unauthenticated" };
    if (!options.platforms.has(input.destination.platform))
      return { kind: "platform_unavailable" };
    const endpointToken = newToken(REGISTRATION_TOKEN_BYTES);
    const manageToken = newToken(REGISTRATION_TOKEN_BYTES);
    const id = uuidv7();
    const created = await options.queries.create(
      {
        id,
        endpointDigest: endpointDigest(endpointToken),
        manageDigest: manageDigest(manageToken),
        userId: holder.userId,
        deviceId: holder.deviceId,
        network: input.network,
        destination: input.destination,
        now: options.clock.now(),
      },
      signal,
    );
    if (!created) {
      // The API revoked this device after it minted the capability.
      options.logger.info("registration.refused", {
        deviceId: holder.deviceId,
        kind: "device_revoked",
      });
      return { kind: "unauthenticated" };
    }
    options.logger.info("registration.created", {
      deviceId: holder.deviceId,
      kind: input.destination.platform,
    });
    return {
      kind: "registered",
      registrationId: id,
      endpoint: new URL(`/push/${endpointToken}`, options.publicOrigin).href,
      manageToken,
    };
  }

  async rotate(
    id: string,
    authorization: string | undefined,
    input: r<RotatePushRegistration>,
    signal: AbortSignal,
  ): Promise<PushRegistrationChanged> {
    const options = this.#options;
    const registration = await this.#managed(id, authorization);
    if (registration === undefined) return { kind: "unauthenticated" };
    if (registration.revoked) return { kind: "registration_revoked" };
    if (!options.platforms.has(input.destination.platform))
      return { kind: "platform_unavailable" };
    const rotated = await options.queries.rotate(
      id,
      input.destination,
      options.clock.now(),
      signal,
    );
    options.logger.info("registration.rotated", {
      kind: input.destination.platform,
      state: rotated ? "rotated" : "revoked",
    });
    return rotated ? { kind: "rotated" } : { kind: "registration_revoked" };
  }

  async revoke(
    id: string,
    authorization: string | undefined,
    signal: AbortSignal,
  ): Promise<PushRegistrationChanged> {
    const registration = await this.#managed(id, authorization);
    if (registration === undefined) return { kind: "unauthenticated" };
    if (!registration.revoked)
      await this.#options.queries.revoke(id, this.#options.clock.now(), signal);
    this.#options.logger.info("registration.revoked", { kind: "device" });
    return { kind: "revoked" };
  }

  /**
   * Revokes every registration of a device the API revoked (P3-14, M4b).
   * The API signs the revocation; manage tokens stay on the devices.
   */
  async revokeDevice(
    deviceId: string,
    authorization: string | undefined,
    signal: AbortSignal,
  ): Promise<DeviceRegistrationsRevoked> {
    const options = this.#options;
    const device = options.verifyRevocation(authorization);
    if (device === null || device.deviceId !== deviceId)
      return { kind: "unauthenticated" };
    const registrations = await options.queries.revokeDevice(
      device,
      options.clock.now(),
      {
        ms: REVOKED_DEVICE_RETENTION_MS,
        purgeLimit: REVOKED_DEVICE_PURGE_LIMIT,
      },
      signal,
    );
    options.logger.info("registration.device_revoked", {
      deviceId,
      count: registrations,
    });
    return { kind: "device_revoked", registrations };
  }

  /** The registration when the manage token in `authorization` is its own. */
  async #managed(id: string, authorization: string | undefined) {
    const token = bearer(authorization);
    if (token === undefined) return undefined;
    const registration = await this.#options.queries.managed(id);
    return registration !== undefined &&
      sameDigest(registration.manageDigest, manageDigest(token))
      ? registration
      : undefined;
  }
}

export function createRegistrations(options: r<RegistrationOptions>) {
  return new PushRegistrations(options);
}
export type Registrations = ReturnType<typeof createRegistrations>;
