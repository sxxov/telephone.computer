import type { PushData } from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { type } from "arktype";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import {
  jwtSegment,
  knownCode,
  retryAfterMs,
  type ForwardRequest,
  type PushSender,
  type SendOutcome,
} from "../sender";
import type { Http2Response, Http2Transport } from "./apns-http2";

export const APNS_ORIGINS = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
} as const;
export type ApnsOrigins = Record<keyof typeof APNS_ORIGINS, string>;

type ApnsConfig = {
  teamId: string;
  keyId: string;
  /** The .p8 signing key's PKCS#8 DER, base64: the file's body without its header lines. */
  privateKey: string;
  /** The app's bundle id. */
  topic: string;
};
type ApnsPolicy = {
  tokenRefreshMs: number;
  payloadBytes: number;
  requestTimeoutMs: number;
};

// The notification shown if the Notification Service Extension cannot replace it in time; the extension
// decrypts on the device and shows the sender and preview (C61).
const FALLBACK_BODY = "New message";
const ApnsError = type({ reason: "string" });
// Reasons that say this token reaches no device of this app.
const INVALID_TOKEN: ReadonlySet<string> = new Set([
  "BadDeviceToken",
  "DeviceTokenNotForTopic",
  "ExpiredToken",
  "Unregistered",
]);
// Reasons that say the provider token itself was refused; the next send signs a fresh one.
const PROVIDER_TOKEN: ReadonlySet<string> = new Set([
  "ExpiredProviderToken",
  "InvalidProviderToken",
  "MissingProviderToken",
]);
// Apple's documented reasons, the only values logged as codes.
const REASONS: ReadonlySet<string> = new Set([
  ...INVALID_TOKEN,
  ...PROVIDER_TOKEN,
  "BadCollapseId",
  "BadExpirationDate",
  "BadMessageId",
  "BadPriority",
  "BadTopic",
  "DuplicateHeaders",
  "IdleTimeout",
  "InvalidPushType",
  "MissingDeviceToken",
  "MissingTopic",
  "PayloadEmpty",
  "TopicDisallowed",
  "BadCertificate",
  "BadCertificateEnvironment",
  "Forbidden",
  "UnrelatedKeyIdInToken",
  "BadEnvironmentKeyIdInToken",
  "BadPath",
  "MethodNotAllowed",
  "PayloadTooLarge",
  "TooManyProviderTokenUpdates",
  "TooManyRequests",
  "InternalServerError",
  "ServiceUnavailable",
  "Shutdown",
]);

function reason(body: string): string | undefined {
  try {
    const parsed = ApnsError(JSON.parse(body));
    return parsed instanceof type.errors ? undefined : parsed.reason;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function payload(data: r<PushData>): string {
  return JSON.stringify({
    aps: {
      alert: { body: FALLBACK_BODY },
      "mutable-content": 1,
      sound: "default",
    },
    ...data,
  });
}

/**
 * Sends a source push to an iOS device through APNs with token-based
 * authentication. It is an alert with `mutable-content`, so the Notification
 * Service Extension runs, decrypts the payload locally and replaces the
 * fallback text.
 */
class ApnsSender implements PushSender {
  readonly #config: r<ApnsConfig>;
  readonly #transport: r<Http2Transport>;
  readonly #origins: r<ApnsOrigins>;
  readonly #clock: Clock;
  readonly #policy: r<ApnsPolicy>;
  readonly #key: KeyObject;
  #cached: { token: string; issuedAt: number } | undefined;

  constructor(
    config: r<ApnsConfig>,
    transport: r<Http2Transport>,
    origins: r<ApnsOrigins>,
    clock: Clock,
    policy: r<ApnsPolicy>,
  ) {
    this.#key = createPrivateKey({
      key: Buffer.from(config.privateKey, "base64"),
      format: "der",
      type: "pkcs8",
    });
    if (this.#key.asymmetricKeyType !== "ec")
      throw new AppError("apns_key_invalid", {});
    this.#config = config;
    this.#transport = transport;
    this.#origins = origins;
    this.#clock = clock;
    this.#policy = policy;
  }

  async send(request: r<ForwardRequest>, signal: AbortSignal) {
    const destination = request.destination;
    if (destination.platform !== "apns")
      throw new AppError("apns_destination_invalid", {});
    const now = this.#clock.now();
    const full = payload(request.data);
    const wake = Buffer.byteLength(full) > this.#policy.payloadBytes;
    const lowPower =
      request.urgency === "low" || request.urgency === "very-low";
    const response = await this.#transport.request(
      {
        origin: this.#origins[destination.environment],
        path: `/3/device/${destination.token}`,
        headers: {
          authorization: `bearer ${this.#providerToken(now)}`,
          "apns-topic": this.#config.topic,
          "apns-push-type": "alert",
          "apns-priority": lowPower ? "5" : "10",
          "apns-expiration":
            request.ttlSeconds === 0
              ? "0"
              : String(Math.floor(now / 1000) + request.ttlSeconds),
          ...(request.topic === undefined
            ? {}
            : { "apns-collapse-id": request.topic }),
          "content-type": "application/json",
        },
        body: wake ? payload(request.wake) : full,
      },
      AbortSignal.any([
        signal,
        AbortSignal.timeout(this.#policy.requestTimeoutMs),
      ]),
    );
    return this.#outcome(response, wake);
  }

  close(): Promise<void> {
    return this.#transport.close();
  }

  /** The ES256 provider token, reused until it is due for refresh or APNs refuses it. */
  #providerToken(now: number): string {
    const cached = this.#cached;
    if (
      cached !== undefined &&
      now - cached.issuedAt < this.#policy.tokenRefreshMs
    )
      return cached.token;
    const unsigned = `${jwtSegment({ alg: "ES256", kid: this.#config.keyId })}.${jwtSegment(
      { iss: this.#config.teamId, iat: Math.floor(now / 1000) },
    )}`;
    const signature = sign("sha256", Buffer.from(unsigned), {
      key: this.#key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    this.#cached = { token: `${unsigned}.${signature}`, issuedAt: now };
    return this.#cached.token;
  }

  #outcome(response: r<Http2Response>, wake: boolean): SendOutcome {
    if (response.status === 200) return { kind: "sent", wake };
    const refused = reason(response.body);
    if (
      response.status === 410 ||
      (refused !== undefined && INVALID_TOKEN.has(refused))
    )
      return { kind: "destination_invalid", code: knownCode(refused, REASONS) };
    if (refused !== undefined && PROVIDER_TOKEN.has(refused))
      this.#cached = undefined;
    const retryAfter = retryAfterMs(
      response.headers["retry-after"],
      this.#clock.now(),
    );
    return {
      kind: "failed",
      code: knownCode(refused, REASONS),
      status: response.status,
      ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }),
    };
  }
}

export function createApnsSender(
  config: r<ApnsConfig>,
  transport: r<Http2Transport>,
  origins: r<ApnsOrigins>,
  clock: Clock,
  policy: r<ApnsPolicy>,
): PushSender {
  return new ApnsSender(config, transport, origins, clock, policy);
}
