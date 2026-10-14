import { randomBytes } from "node:crypto";
import { createWriteStream, openSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readLines } from "./api-process";

// Push for the local end-to-end backend (plan064 M0), started by `mobile-e2e-stack.ts --relay`:
// - the notification relay on this machine. It sends through real FCM when FCM_SERVICE_ACCOUNT holds the
//   owner's service account key (C119), loaded into the environment when the stack starts and never printed.
// - the fake source's server. The fake connector (go/fakeconnector/push.go) registers its web push endpoint
//   at 127.0.0.1:8791 (`adb reverse tcp:8791 tcp:8791`), as WhatsApp's server keeps a companion's endpoint;
//   `POST /push` there sends a source push to it, web push encrypted as WhatsApp's are, and answers when the
//   relay has handed it to FCM.

export const FAKE_SOURCE_PORT = 8791;
// A source push the size of a short WhatsApp web push; the device only wakes on it (M0 note).
const SOURCE_PUSH_BYTES = 300;
// FCM drops a message it cannot deliver within its TTL; `POST /push?ttl=<seconds>` sets a longer one, for
// example across a reboot.
const SOURCE_PUSH_TTL_SECONDS = 60;
const MAX_SOURCE_PUSH_TTL_SECONDS = 2_419_200;

type RelayOptions = {
  root: string;
  port: number;
  publicOrigin: string;
  capabilityPublicKey: string;
  repository: string;
};

/** Starts the relay's production entrypoint and resolves once both listeners are up. */
export async function startRelay(options: r<RelayOptions>) {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    PORT: String(options.port),
    PUBLIC_HOST: "127.0.0.1",
    PRIVATE_PORT: String(options.port + 2),
    PRIVATE_HOST: "127.0.0.1",
    SHUTDOWN_GRACE_MS: "2000",
    PUBLIC_ORIGIN: options.publicOrigin,
    REGISTRATION_DB_URL: pathToFileURL(join(options.root, "relay.db")).href,
    PUSH_CAPABILITY_PUBLIC_KEY: options.capabilityPublicKey,
  };
  const account = process.env.FCM_SERVICE_ACCOUNT;
  if (account !== undefined && account !== "")
    env.FCM_SERVICE_ACCOUNT = account;
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "packages/server/notification-relay/src/main.ts",
    ],
    {
      cwd: options.repository,
      env,
      stdout: "pipe",
      stderr: openSync(join(options.root, "relay-stderr.log"), "a"),
    },
  );
  const listening = Promise.withResolvers<void>();
  const up = new Set<string>();
  const log = createWriteStream(join(options.root, "relay.log"), {
    flags: "a",
  });
  void readLines(child.stdout, (line) => {
    log.write(`${line}\n`);
    const event = JSON.parse(line) as { event?: string; kind?: string };
    if (event.event !== "relay.listening" || event.kind === undefined) return;
    up.add(event.kind);
    if (up.has("public") && up.has("private")) listening.resolve();
  }).finally(() => log.end());
  void child.exited.then((code) =>
    listening.reject(
      new Error(`the relay exited (${code}); see ${options.root}`),
    ),
  );
  await listening.promise;
  return child;
}

type SourcePushAnswer = { status: number; sentAt: number; answeredAt: number };

/**
 * The fake source's server. It keeps each account's latest endpoint in memory and sends a push to the
 * relay's own loopback listener at the endpoint's path, so no public origin is needed. Endpoints are secret
 * URLs and are never printed.
 */
export function startFakeSource(
  relayOrigin: string,
  onRegistered: (accounts: number) => void,
) {
  const endpoints = new Map<string, string>();
  const push = async (
    empty: boolean,
    ttlSeconds: number,
  ): Promise<SourcePushAnswer[]> => {
    const answers: SourcePushAnswer[] = [];
    for (const endpoint of endpoints.values()) {
      const sentAt = Date.now();
      const response = await fetch(
        `${relayOrigin}${new URL(endpoint).pathname}`,
        {
          method: "POST",
          headers: {
            ttl: String(ttlSeconds),
            urgency: "high",
            ...(empty ? {} : { "content-encoding": "aes128gcm" }),
          },
          body: empty ? new Uint8Array() : randomBytes(SOURCE_PUSH_BYTES),
        },
      );
      answers.push({ status: response.status, sentAt, answeredAt: Date.now() });
    }
    return answers;
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: FAKE_SOURCE_PORT,
    fetch: async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/registrations") {
        const body = (await request.json()) as {
          accountId?: unknown;
          endpoint?: unknown;
        };
        if (
          typeof body.accountId !== "string" ||
          typeof body.endpoint !== "string"
        )
          return new Response(null, { status: 400 });
        endpoints.set(body.accountId, body.endpoint);
        onRegistered(endpoints.size);
        return new Response(null, { status: 204 });
      }
      if (request.method === "POST" && url.pathname === "/push") {
        if (endpoints.size === 0) return Response.json([], { status: 409 });
        const ttl = Number(
          url.searchParams.get("ttl") ?? SOURCE_PUSH_TTL_SECONDS,
        );
        if (
          !Number.isInteger(ttl) ||
          ttl < 0 ||
          ttl > MAX_SOURCE_PUSH_TTL_SECONDS
        )
          return new Response(null, { status: 400 });
        return Response.json(await push(url.searchParams.has("empty"), ttl));
      }
      return new Response(null, { status: 404 });
    },
  });
  return { stop: () => server.stop(true) };
}
