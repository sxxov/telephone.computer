import { ProviderToken, type AuthProvider } from "@common/contracts/http/auth";
import {
  ListDevicesResult,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
import {
  ListGroupsResult,
  ReadSelectionResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import { digest } from "@server/common/platform/digest";
import { ArkErrors, type } from "arktype";
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines } from "../support/api-process";
import {
  FAKE_ACCOUNT_ID,
  FIXED_SPACE_IDS,
  callerOf,
} from "../support/mobile-e2e-seed";
import { makeTempDir } from "../support/tmp";

// `scripts/mobile-e2e-stack.ts` as UI work runs it: a child process on its own ports and root. It is read the
// way a tool reads it (the `mobile_e2e.ready` line) and then through the API, signed in the way an end-to-end
// build signs in (a token from the stack's sign-in port, the real sign-in endpoint).

const script = fileURLToPath(
  new URL("../../scripts/mobile-e2e-stack.ts", import.meta.url),
);
const READY_TIMEOUT_MS = 120_000;
const STOP_TIMEOUT_MS = 30_000;
const PORTS = 4;
const PORT_RANGE_START = 20_000;
const PORT_RANGE_SIZE = 20_000;
const Ready = type({
  event: "'mobile_e2e.ready'",
  controlUrl: "string",
  signInUrl: "string",
  spaces: { falconTeam: "string", lunchPlans: "string" },
  appleSpaces: { falconTeam: "string", lunchPlans: "string" },
  root: "string",
});

/**
 * The first port of four consecutive ones nothing holds (the stack uses port to port + 3). They are taken below
 * the range the OS gives to ports asked for as 0, which the stack's own helper servers use, so none of them is
 * handed one of the four.
 */
async function freePorts(): Promise<number> {
  for (;;) {
    const base = PORT_RANGE_START + Math.floor(Math.random() * PORT_RANGE_SIZE);
    const probes: ReturnType<typeof Bun.serve>[] = [];
    try {
      for (let i = 0; i < PORTS; i++)
        probes.push(
          Bun.serve({
            hostname: "127.0.0.1",
            port: base + i,
            fetch: () => new Response(null),
          }),
        );
      return base;
    } catch (error) {
      if (!(error instanceof Error && "code" in error)) throw error;
    } finally {
      await Promise.all(probes.map((probe) => probe.stop(true)));
    }
  }
}

/** The fake phone's chats by the name the app shows, and the key each has under the e2e account. */
const CHATS = {
  falcon: "120363000000000101@g.us",
  aisha: "201000000001@lid",
  mum: "201000000004@lid",
  badminton: "120363000000000102@g.us",
  ben: "201000000002@lid",
};
function keyOf(conversationId: string): string {
  return digest(CHAT_KEY_DOMAIN, [
    "whatsapp",
    FAKE_ACCOUNT_ID,
    null,
    conversationId,
  ]);
}

const root = await makeTempDir("mobile-e2e-seed-");
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

type Line = typeof Ready.infer;
type Stack = Awaited<ReturnType<typeof startStack>>;

/** Starts the stack on four free ports and a root of its own, and resolves once its ready line is printed. */
async function startStack(name: string, extraArgs: readonly string[]) {
  const port = await freePorts();
  const stackRoot = join(root, name);
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      script,
      "--port",
      String(port),
      "--root",
      stackRoot,
      ...extraArgs,
    ],
    {
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const ready = Promise.withResolvers<Line>();
  const stderr = new Response(child.stderr).text();
  void readLines(child.stdout, (text) => {
    const parsed = Ready(JSON.parse(text));
    if (!(parsed instanceof ArkErrors)) ready.resolve(parsed);
  });
  void child.exited.then(async (code) =>
    ready.reject(new Error(`the stack exited (${code}): ${await stderr}`)),
  );
  const line = await Promise.race([
    ready.promise,
    Bun.sleep(READY_TIMEOUT_MS).then(() => {
      throw new Error("the stack was not ready in time");
    }),
  ]);
  return {
    line,
    root: stackRoot,
    stop: async () => {
      child.kill("SIGTERM");
      await child.exited;
    },
  };
}

/** A caller signed in as the stack's e2e user of the provider, the way an end-to-end build signs in. */
async function signedIn(stack: r<Stack>, provider: AuthProvider) {
  const caller = callerOf(stack.line.controlUrl, "0.1.0");
  const token = ProviderToken(
    await (
      await fetch(`${stack.line.signInUrl}/sign-in-token?provider=${provider}`)
    ).json(),
  );
  if (token instanceof ArkErrors) throw new Error("no sign-in token");
  const response = await caller("/api/auth/sign-in/social", {
    provider,
    idToken: { token: token.token, nonce: token.nonce },
  });
  await response.arrayBuffer();
  expect(response.status).toBe(200);
  return caller;
}

async function selectionOf(
  caller: Awaited<ReturnType<typeof signedIn>>,
  groupId: string,
) {
  const result = parseResponse(
    ReadSelectionResult,
    await (await caller(`/v2/groups/${groupId}/selection`)).json(),
  );
  if (result instanceof ArkErrors || result.kind !== "selection")
    throw new Error("the selection was not read");
  return result.items.map((item) => item.chatKey).sort();
}

/** Both Spaces of a user as the app reads them: ids, names and the chat keys each holds. */
async function checkSpaces(stack: r<Stack>, provider: AuthProvider) {
  const ids =
    provider === "google" ? stack.line.spaces : stack.line.appleSpaces;
  expect(ids).toEqual(FIXED_SPACE_IDS[provider]);
  const caller = await signedIn(stack, provider);
  const listed = parseResponse(
    ListGroupsResult,
    await (await caller("/v2/groups")).json(),
  );
  if (listed instanceof ArkErrors || listed.kind !== "listed")
    throw new Error("the Spaces were not listed");
  expect(
    listed.items.map((item) => [
      item.groupId,
      item.name,
      item.status,
      item.role,
    ]),
  ).toEqual([
    [ids.falconTeam, "Falcon team", "active", "owner"],
    [ids.lunchPlans, "Lunch plans", "active", "owner"],
  ]);
  const falcon = await selectionOf(caller, ids.falconTeam);
  const lunch = await selectionOf(caller, ids.lunchPlans);
  expect(falcon).toEqual(
    [CHATS.falcon, CHATS.aisha, CHATS.badminton, CHATS.ben].map(keyOf).sort(),
  );
  expect(lunch).toEqual([CHATS.aisha, CHATS.badminton].map(keyOf).sort());
  expect([...falcon, ...lunch]).not.toContain(keyOf(CHATS.mum));
  return caller;
}

const plain = await startStack("plain", []);
afterAll(() => plain.stop(), STOP_TIMEOUT_MS);

for (const provider of ["google", "apple"] as const) {
  test(`${provider}: two paid Spaces with the fixed ids and Mum in none, and no seed phone left in Settings`, async () => {
    const caller = await checkSpaces(plain, provider);
    const devices = parseResponse(
      ListDevicesResult,
      await (await caller("/v2/devices")).json(),
    );
    if (devices instanceof ArkErrors || devices.kind !== "devices")
      throw new Error("the devices were not listed");
    expect(devices.items).toEqual([]);
  });
}

test("the seeded Spaces use two of the four grants, so the app can still create two", () => {
  const db = new Database(join(plain.root, "control.db"), { readonly: true });
  try {
    const rows = db
      .query(
        "SELECT substr(id, 11, 6) AS provider, count(*) AS total, count(consumed_group_id) AS used FROM pilot_grants GROUP BY 1 ORDER BY 1",
      )
      .all();
    expect(rows).toEqual([
      { provider: "apple-", total: 4, used: 2 },
      { provider: "google", total: 4, used: 2 },
    ]);
  } finally {
    db.close();
  }
});

test("the app registers its own phone after the seed phone was revoked", async () => {
  const caller = await signedIn(plain, "google");
  const registered = parseResponse(
    RegisterDeviceResult,
    await (
      await caller("/v2/devices", { installationId: "the-app-phone" })
    ).json(),
  );
  if (registered instanceof ArkErrors) throw new Error("not readable");
  expect(registered.kind).toBe("registered");
});

test(
  "with the relay, the seed phones' revocation reaches it and the Spaces are the same",
  async () => {
    const relayed = await startStack("relayed", ["--relay"]);
    try {
      await checkSpaces(relayed, "google");
      await checkSpaces(relayed, "apple");
      const log = readFileSync(join(relayed.root, "api.log"), "utf8");
      expect(log).toContain('"event":"push.devices_revoked","count":2');
      expect(log).not.toContain("push.relay_revocation_failed");
    } finally {
      await relayed.stop();
    }
  },
  READY_TIMEOUT_MS + STOP_TIMEOUT_MS,
);
