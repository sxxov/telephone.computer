import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { DeveloperNotification } from "./google";

/** Pub/Sub's push request body: the message, whose `data` is the base64 JSON of a developer notification. */
const PushEnvelope = type({
  message: { data: "string", messageId: "string > 0" },
});

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

type PubSubOptions = {
  /** Google's published signing keys, the ones Sign in with Google uses. */
  keys: JWTVerifyGetKey;
  /** The push endpoint's URL as configured on the subscription: the token's audience. */
  audience: string;
  /** The service account the subscription pushes as: the token's email. */
  serviceAccount: string;
  clock: Clock;
  toleranceS: number;
  logger: ReturnType<typeof createLogger>;
};

export type PushCheck =
  | { kind: "message"; messageId: string; notification: DeveloperNotification }
  | { kind: "unauthenticated" }
  | { kind: "invalid" };

/**
 * Checks a Pub/Sub push for the Real-time Developer Notifications (C129): the bearer token is Google's
 * OpenID token for the subscription's service account and this endpoint's URL, so only that subscription's
 * messages are accepted; the body is then decoded. The keys and the clock are injected.
 */
export function createPubSubVerifier(options: r<PubSubOptions>) {
  async function authenticated(header: string | undefined): Promise<boolean> {
    const token = /^Bearer (.+)$/.exec(header ?? "")?.[1];
    if (token === undefined) return false;
    try {
      const { payload } = await jwtVerify(token, options.keys, {
        algorithms: ["RS256"],
        issuer: GOOGLE_ISSUERS,
        audience: options.audience,
        clockTolerance: options.toleranceS,
        currentDate: new Date(options.clock.now()),
      });
      return (
        payload.email === options.serviceAccount &&
        payload.email_verified === true
      );
    } catch (error) {
      if (error instanceof errors.JOSEError) {
        options.logger.warn("billing.proof_refused", {
          kind: "google_play",
          code: error.code,
        });
        return false;
      }
      throw error;
    }
  }
  return {
    async check(
      authorization: string | undefined,
      body: unknown,
    ): Promise<PushCheck> {
      if (!(await authenticated(authorization)))
        return { kind: "unauthenticated" };
      const envelope = PushEnvelope(body);
      if (envelope instanceof type.errors) return { kind: "invalid" };
      let decoded: unknown;
      try {
        decoded = JSON.parse(
          Buffer.from(envelope.message.data, "base64").toString("utf8"),
        );
      } catch (error) {
        if (error instanceof SyntaxError) return { kind: "invalid" };
        throw error;
      }
      const notification = DeveloperNotification(decoded);
      return notification instanceof type.errors
        ? { kind: "invalid" }
        : {
            kind: "message",
            messageId: envelope.message.messageId,
            notification,
          };
    },
  };
}
export type PubSubVerifier = ReturnType<typeof createPubSubVerifier>;
