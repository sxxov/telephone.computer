import {
  PushRegistrationChanged,
  PushRegistrationCreated,
} from "@common/contracts/http/push";
import { parseResponse } from "@common/contracts/parse-response";
import { createLogger } from "@server/common/platform/logger";
import { createHttp2Transport } from "@server/notification-relay/adapters/apns-http2";
import { Env } from "@server/notification-relay/env";
import { PLATFORM_RESPONSE_BYTES } from "@server/notification-relay/limits";
import { startRelay } from "@server/notification-relay/runtime";
import { createSenders } from "@server/notification-relay/senders";
import { type } from "arktype";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createManualClock } from "./clock";
import {
  apnsKey,
  capabilityKeys,
  capabilityMinter,
  doorbellMinter,
  revocationMinter,
  serviceAccount,
} from "./relay-keys";
import { startFakeApns, startFakeFcm } from "./relay-platforms";
import { makeTempDir } from "./tmp";

export const RELAY_NOW = 1_800_000_000_000;
export const RELAY_PUBLIC_ORIGIN = "https://relay.example.test";

type Destination =
  | { platform: "apns"; environment: "production" | "sandbox"; token: string }
  | { platform: "fcm"; token: string };

async function created(response: Response) {
  const result = parseResponse(PushRegistrationCreated, await response.json());
  if (result instanceof type.errors || result.kind !== "registered")
    throw new Error("Unexpected relay registration response");
  return result;
}

async function changed(response: Response) {
  const result = parseResponse(PushRegistrationChanged, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error("Unexpected relay registration response");
  return { status: response.status, result };
}

type HarnessOptions = {
  /** The API's push capability key pair, when an API under test signs with it too. */
  keys?: ReturnType<typeof capabilityKeys>;
  /** The relay clock's start, to match an API under test's own clock. */
  now?: number;
};

/** Fake APNs and FCM servers, and a relay environment whose credentials they accept. */
async function relaySetup(options: r<HarnessOptions>) {
  const apns = await startFakeApns();
  const fcm = startFakeFcm();
  const directory = await makeTempDir("telephone-computer-relay-");
  const keys = options.keys ?? capabilityKeys();
  const service = serviceAccount(fcm.tokenUri);
  fcm.trust(service.publicKey);
  const env = Env.assert({
    PORT: "0",
    PRIVATE_PORT: "0",
    PUBLIC_HOST: "127.0.0.1",
    PRIVATE_HOST: "127.0.0.1",
    SHUTDOWN_GRACE_MS: "1000",
    PUBLIC_ORIGIN: RELAY_PUBLIC_ORIGIN,
    REGISTRATION_DB_URL: pathToFileURL(join(directory, "relay.db")).href,
    PUSH_CAPABILITY_PUBLIC_KEY: keys.publicKey,
    APNS_TEAM_ID: "TEAM123456",
    APNS_KEY_ID: "KEY1234567",
    APNS_PRIVATE_KEY: apnsKey().privateKey,
    APNS_TOPIC: "computer.telephone.messenger",
    FCM_SERVICE_ACCOUNT: JSON.stringify(service.account),
  });
  return { apns, fcm, directory, keys, env };
}

/** Calls to the relay's public listener, as a device and a source make them. */
function relayClient(
  origin: string,
  mint: (userId: string, deviceId: string) => string,
) {
  const call = (path: string, init: r<RequestInit> = {}) =>
    // fetch reads the request options without writing them.
    fetch(`${origin}${path}`, init as RequestInit);
  return {
    origin,
    mint,
    call,
    register: async (
      destination: r<Destination>,
      deviceId = "device-1",
      network: "whatsapp" | "instagram" | "facebook_messenger" = "whatsapp",
    ) => {
      const response = await call("/v2/registrations", {
        method: "POST",
        headers: {
          authorization: mint("user-1", deviceId),
          "content-type": "application/json",
        },
        body: JSON.stringify({ network, destination }),
      });
      const result = await created(response);
      // The source posts to the public origin; the test reaches the same path on loopback.
      const path = new URL(result.endpoint).pathname;
      return { ...result, path };
    },
    change: async (
      id: string,
      manageToken: string,
      method: "PUT" | "DELETE",
      destination?: r<Destination>,
    ) =>
      changed(
        await call(`/v2/registrations/${id}`, {
          method,
          headers: { authorization: `Bearer ${manageToken}` },
          ...(destination === undefined
            ? {}
            : { body: JSON.stringify({ destination }) }),
        }),
      ),
    push: (
      path: string,
      body: r<Uint8Array>,
      headers: r<Record<string, string>>,
    ) =>
      call(path, {
        method: "POST",
        headers: { ...headers },
        body: body as Uint8Array<ArrayBuffer>,
      }),
  };
}

/**
 * A relay started through `startRelay` on loopback, with a file registration
 * database, the API's capability minter, and fake APNs and FCM servers behind
 * the real HTTP/2 and fetch transports.
 */
export async function startRelayHarness(options: r<HarnessOptions> = {}) {
  const { apns, fcm, directory, keys, env } = await relaySetup(options);
  const lines: string[] = [];
  const logged = new EventTarget();
  const logger = createLogger({
    service: "notification-relay",
    sink: (line) => {
      lines.push(line);
      logged.dispatchEvent(new Event("line"));
    },
    strict: true,
  });
  const clock = createManualClock(options.now ?? RELAY_NOW);
  /** Resolves once the relay has logged `event` `times` times. */
  const logs = (event: string, times = 1) =>
    new Promise<void>((resolve) => {
      const seen = () =>
        lines.filter(
          (line) => (JSON.parse(line) as { event?: string }).event === event,
        ).length >= times;
      if (seen()) return resolve();
      const check = () => {
        if (!seen()) return;
        logged.removeEventListener("line", check);
        resolve();
      };
      logged.addEventListener("line", check);
    });
  const senders = createSenders(env, {
    apns: {
      transport: createHttp2Transport(logger, PLATFORM_RESPONSE_BYTES),
      origins: { production: apns.origin, sandbox: apns.origin },
    },
    fcm: { request: fetch, base: fcm.base },
    clock,
    logger,
  });
  const relay = await startRelay(env, {
    logger,
    clock,
    request: fetch,
    senders,
  });
  return {
    apns,
    fcm,
    clock,
    lines,
    logs,
    privateOrigin: `http://127.0.0.1:${relay.privatePort}`,
    /** The API's device revocation for (user, device), as an Authorization header. */
    revocation: revocationMinter(keys.signingKey, clock),
    /** The API's feed doorbell for a user, as an Authorization header (M4d). */
    doorbell: doorbellMinter(keys.signingKey, clock),
    ...relayClient(
      `http://127.0.0.1:${relay.publicPort}`,
      capabilityMinter(keys.signingKey, clock),
    ),
    close: async () => {
      try {
        await relay.shutdown();
      } finally {
        await apns.close();
        await fcm.close();
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}
