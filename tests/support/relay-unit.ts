import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import {
  createCapabilityVerifier,
  createRevocationVerifier,
} from "@server/notification-relay/capability";
import {
  createDelivery,
  type SourcePush,
} from "@server/notification-relay/deliver";
import { DELIVERY_DEDUPE_WINDOW_MS } from "@server/notification-relay/limits";
import { createRegistrations } from "@server/notification-relay/registrations";
import type {
  ForwardRequest,
  Platform,
  PushSender,
  SendOutcome,
  Senders,
} from "@server/notification-relay/sender";
import { randomBytes } from "node:crypto";
import { createManualClock } from "./clock";
import {
  capabilityKeys,
  capabilityMinter,
  revocationMinter,
} from "./relay-keys";
import { createRecordingQueries } from "./relay-queries";

export const RELAY_ORIGIN = "https://relay.example.test";
export const APNS_TOKEN = "ab".repeat(32);
export const FCM_TOKEN = "fcm-device-token:APA91b_test-token";

type Step = SendOutcome | Error | Promise<SendOutcome>;

/** A sender that records what it was asked to send and answers with the queued steps (sent by default). */
export function fakeSender() {
  const requests: ForwardRequest[] = [];
  const steps: Step[] = [];
  const sender: PushSender = {
    send: async (request) => {
      requests.push(request as ForwardRequest);
      const step = steps.shift() ?? { kind: "sent", wake: false };
      if (step instanceof Error) throw step;
      return step;
    },
    close: async () => {},
  };
  return {
    sender,
    requests,
    next: (step: r<Step>) => steps.push(step as Step),
  };
}

/** One encrypted source push: random bytes stand in for RFC 8291 ciphertext. */
export function sourcePush(bytes = 256): {
  push: SourcePush;
  raw: Buffer;
} {
  const raw = randomBytes(bytes);
  return {
    raw,
    push: {
      encoding: "aes128gcm",
      body: raw.toString("base64url"),
      bodyBytes: raw.length,
      ttlSeconds: 3600,
      urgency: "high",
    },
  };
}

/** Registrations and delivery over recording queries, a manual clock and a strict captured logger. */
export function relayUnit(
  senders: r<Senders>,
  platforms: readonly Platform[] = ["apns", "fcm"],
) {
  const clock = createManualClock(1_800_000_000_000);
  const lines: string[] = [];
  const logger = createLogger({
    service: "notification-relay",
    sink: (line) => lines.push(line),
    strict: true,
  });
  const keys = capabilityKeys();
  const store = createRecordingQueries(DELIVERY_DEDUPE_WINDOW_MS);
  const registrations = createRegistrations({
    queries: store.queries,
    verify: createCapabilityVerifier(keys.publicKey, clock),
    verifyRevocation: createRevocationVerifier(keys.publicKey, clock),
    clock,
    logger,
    publicOrigin: RELAY_ORIGIN,
    platforms: new Set(platforms),
  });
  const deliver = createDelivery(
    store.queries,
    senders,
    clock,
    logger,
    createRegistry(),
  );
  const mint = capabilityMinter(keys.signingKey, clock);
  return {
    clock,
    lines,
    store,
    registrations,
    mint,
    revocation: revocationMinter(keys.signingKey, clock),
    keys,
    deliver: (token: string, push: r<SourcePush>) =>
      deliver(token, push, new AbortController().signal),
    /** Registers a device and returns the endpoint token its source would post to. */
    register: async (platform: Platform, deviceId = "device-1") => {
      const created = await registrations.create(
        mint("user-1", deviceId),
        {
          network: "whatsapp",
          destination:
            platform === "apns"
              ? { platform, environment: "production", token: APNS_TOKEN }
              : { platform, token: FCM_TOKEN },
        },
        new AbortController().signal,
      );
      if (created.kind !== "registered") throw new Error(created.kind);
      const token = new URL(created.endpoint).pathname.split("/")[2] ?? "";
      return { ...created, token };
    },
  };
}
