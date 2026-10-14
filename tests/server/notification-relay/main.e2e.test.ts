import { systemClock } from "@server/common/platform/clock";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readLines } from "../../support/api-process";
import {
  apnsKey,
  capabilityKeys,
  capabilityMinter,
  serviceAccount,
} from "../../support/relay-keys";
import { makeTempDir } from "../../support/tmp";

const ListeningEvent = type({
  event: "string",
  "kind?": "string",
  "port?": "number",
});

function spawnRelay(env: r<Record<string, string>>) {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(
        new URL(
          "../../../packages/server/notification-relay/src/main.ts",
          import.meta.url,
        ),
      ),
    ],
    {
      cwd: fileURLToPath(new URL("../../../", import.meta.url)),
      env: { ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const ports = Promise.withResolvers<{ public: number; private: number }>();
  const listening: Record<string, number> = {};
  const lines: string[] = [];
  const output = readLines(child.stdout, (line) => {
    lines.push(line);
    const event = ListeningEvent.assert(JSON.parse(line));
    if (event.event !== "relay.listening" || event.port === undefined) return;
    listening[event.kind ?? ""] = event.port;
    if (listening.public !== undefined && listening.private !== undefined)
      ports.resolve({ public: listening.public, private: listening.private });
  });
  const exited = Promise.all([
    child.exited,
    output,
    new Response(child.stderr).text(),
  ]).then(([code, , stderr]) => ({ code, stderr }));
  void exited.then(({ code }) =>
    ports.reject(new Error(`Relay exited (${code}): ${lines.join("\n")}`)),
  );
  return { child, ports: ports.promise, exited, lines };
}

async function relayEnvironment() {
  const directory = await makeTempDir("telephone-computer-relay-main-");
  const keys = capabilityKeys();
  return {
    keys,
    directory,
    env: {
      PORT: "0",
      PUBLIC_HOST: "127.0.0.1",
      PRIVATE_PORT: "0",
      PRIVATE_HOST: "127.0.0.1",
      SHUTDOWN_GRACE_MS: "2000",
      PUBLIC_ORIGIN: "https://relay.example.test",
      REGISTRATION_DB_URL: pathToFileURL(join(directory, "relay.db")).href,
      PUSH_CAPABILITY_PUBLIC_KEY: keys.publicKey,
      APNS_TEAM_ID: "TEAM123456",
      APNS_KEY_ID: "KEY1234567",
      APNS_PRIVATE_KEY: apnsKey().privateKey,
      APNS_TOPIC: "computer.telephone.messenger",
      // Never called: no push reaches this relay, so no request leaves for Google or Apple.
      FCM_SERVICE_ACCOUNT: JSON.stringify(
        serviceAccount("https://oauth2.googleapis.com/token").account,
      ),
    },
  };
}

test("actual relay main serves registrations on its listeners and exits cleanly on SIGTERM", async () => {
  const setup = await relayEnvironment();
  const relay = spawnRelay(setup.env);
  try {
    const ports = await relay.ports;
    const origin = `http://127.0.0.1:${ports.public}`;
    expect(await (await fetch(`${origin}/health`)).json()).toEqual({
      kind: "healthy",
    });
    const ready = await fetch(`http://127.0.0.1:${ports.private}/ready`);
    expect(await ready.json()).toEqual({ kind: "ready" });
    expect((await fetch(`${origin}/metrics`)).status).toBe(404);
    const created = await fetch(`${origin}/v2/registrations`, {
      method: "POST",
      headers: {
        authorization: capabilityMinter(setup.keys.signingKey, systemClock)(
          "user-1",
          "device-1",
        ),
      },
      body: JSON.stringify({
        network: "whatsapp",
        destination: { platform: "fcm", token: "fcm-device-token" },
      }),
    });
    expect(created.status).toBe(201);
    const registration = (await created.json()) as {
      registrationId: string;
      manageToken: string;
    };
    const revoked = await fetch(
      `${origin}/v2/registrations/${registration.registrationId}`,
      {
        method: "DELETE",
        headers: { authorization: `Bearer ${registration.manageToken}` },
      },
    );
    expect(await revoked.json()).toEqual({ kind: "revoked" });
    relay.child.kill("SIGTERM");
    expect(await relay.exited).toEqual({ code: 0, stderr: "" });
    expect(relay.lines.join("")).toContain(
      '"event":"relay.platforms","count":2',
    );
  } finally {
    if (relay.child.exitCode === null) relay.child.kill("SIGKILL");
    await relay.exited;
    await rm(setup.directory, { recursive: true, force: true });
  }
});

test("actual relay main refuses to start with a key that is not Ed25519", async () => {
  const setup = await relayEnvironment();
  const relay = spawnRelay({
    ...setup.env,
    PUSH_CAPABILITY_PUBLIC_KEY: apnsKey().privateKey,
  });
  try {
    await expect(relay.ports).rejects.toThrow("Relay exited (1)");
    expect((await relay.exited).code).toBe(1);
    expect(relay.lines.join("")).toContain('"event":"relay.startup_failed"');
  } finally {
    await rm(setup.directory, { recursive: true, force: true });
  }
});
