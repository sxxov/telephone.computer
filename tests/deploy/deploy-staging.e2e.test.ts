import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnvFile } from "../../scripts/owner-run/stack-env";
import {
  checkMachines,
  registrationRoundTrip,
} from "../../scripts/deploy/backend/checks";
import {
  createRunner,
  type Command,
  type Spawn,
} from "../../scripts/deploy/backend/exec";
import { STAGING, flyOrigin } from "../../scripts/deploy/backend/names";
import { runDeploy } from "../../scripts/deploy/backend/run";
import {
  generateSecrets,
  readSecretFile,
  secretPath,
} from "../../scripts/deploy/backend/secrets";
import type { Deps, Settings } from "../../scripts/deploy/backend/steps";
import { readLines } from "../support/api-process";
import { STAGING_FILES, extractCheckout } from "../support/deploy-files";
import { capabilityKeys, serviceAccount } from "../support/relay-keys";
import { makeTempDir } from "../support/tmp";

// The staging relay deploy end to end on this machine: the script's own steps run for real (its files, its checks), the
// `fly` and `turso` commands are answered by a fake account, and the relay is the production entrypoint started with
// the staging config's [env] and exactly the secrets the script handed to `fly secrets import`.

const RELAY = STAGING.apps.relay;
const ORIGIN = flyOrigin(RELAY);
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const repository = fileURLToPath(new URL("../../", import.meta.url));

type Recorded = { argv: string[]; cwd: string };
type Account = {
  apps: string[];
  databases: string[];
  ips: string[];
  recorded: Recorded[];
  imported: string | undefined;
  tokens: number;
  failOn: string | undefined;
  /** The config `fly deploy` was given, read from the checkout it ran in. */
  deployed: string | undefined;
};

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });

/** What a command prints, given the command, its arguments and the account it acts on. */
type Route = (
  command: r<Command>,
  argv: readonly string[],
  account: wr<Account>,
) => string;
const json = (value: unknown) => JSON.stringify(value);

const ROUTES: readonly (readonly [string, Route])[] = [
  ["tar -xf", (_command, argv) => extractCheckout(argv)],
  [
    "fly apps list",
    (_command, _argv, account) => json(account.apps.map((Name) => ({ Name }))),
  ],
  [
    "fly apps create",
    (_command, argv, account) => (account.apps.push(argv[3] ?? ""), ""),
  ],
  [
    "turso db list",
    (_command, _argv, account) =>
      [
        "NAME  GROUP  URL",
        ...account.databases.map(
          (name) => `${name}  ${STAGING.tursoGroup}  libsql://${name}.turso.io`,
        ),
      ].join("\n"),
  ],
  [
    "turso db create",
    (_command, argv, account) => (account.databases.push(argv[3] ?? ""), ""),
  ],
  ["turso db show", (_command, argv) => `libsql://${argv[3]}-owner.turso.io\n`],
  [
    "turso db tokens create",
    (_command, _argv, account) =>
      `tok-${++account.tokens}-synthetic-database-token\n`,
  ],
  [
    "fly secrets import",
    (command, _argv, account) => {
      account.imported = readFileSync(command.stdinFile ?? "", "utf8");
      return "";
    },
  ],
  [
    "fly ips list",
    (_command, _argv, account) => json(account.ips.map((Type) => ({ Type }))),
  ],
  [
    "fly ips allocate-v4",
    (_command, _argv, account) => (account.ips.push("shared_v4"), ""),
  ],
  [
    "fly ips allocate-v6",
    (_command, _argv, account) => (account.ips.push("v6"), ""),
  ],
  ["git rev-parse", () => `${COMMIT}\n`],
  [
    "fly machine list",
    () =>
      json(
        ["m1", "m2"].map((id) => ({
          id,
          state: "started",
          region: STAGING.region,
          checks: [{ name: "servicecheck-00-http-8080", status: "passing" }],
        })),
      ),
  ],
];

/** A Fly and Turso account that holds other projects, answering the commands the script runs. */
function fakeAccount(): Account & { spawn: Spawn } {
  const account: Account = {
    apps: ["telephone-computer", "fly-builder-snowy-123"],
    databases: ["out-of-pitch-main", "the-fame-main"],
    ips: [],
    recorded: [],
    imported: undefined,
    tokens: 0,
    failOn: undefined,
    deployed: undefined,
  };
  const spawn: Spawn = (command, cwd) => {
    const argv = [...command.argv];
    account.recorded.push({ argv, cwd });
    const line = argv.join(" ");
    if (line.startsWith("fly deploy"))
      account.deployed = readFileSync(join(cwd, argv[3] ?? ""), "utf8");
    if (account.failOn !== undefined && line.startsWith(account.failOn))
      return Promise.resolve({ exitCode: 1, stdout: "", stderr: "denied" });
    const route = ROUTES.find(([prefix]) => line.startsWith(prefix));
    return Promise.resolve(ok(route?.[1](command, argv, account) ?? ""));
  };
  return Object.assign(account, { spawn });
}

type RunningRelay = { origin: string; stop: () => Promise<void> };
const relays: RunningRelay[] = [];

/** The relay's production entrypoint on loopback with `env`; resolves once its public listener is up. */
async function startRelay(
  env: r<Record<string, string>>,
): Promise<RunningRelay> {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      join(repository, "packages/server/notification-relay/src/main.ts"),
    ],
    {
      cwd: repository,
      env: { ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const port = Promise.withResolvers<number>();
  void readLines(child.stdout, (line) => {
    const event = JSON.parse(line) as {
      event?: string;
      kind?: string;
      port?: number;
    };
    if (
      event.event === "relay.listening" &&
      event.kind === "public" &&
      event.port !== undefined
    )
      port.resolve(event.port);
  });
  void child.exited.then(async (code) =>
    port.reject(
      new Error(
        `the relay exited (${code}): ${await new Response(child.stderr).text()}`,
      ),
    ),
  );
  const running = {
    origin: `http://127.0.0.1:${await port.promise}`,
    stop: async () => {
      child.kill("SIGTERM");
      await child.exited;
    },
  };
  relays.push(running);
  return running;
}

/** The relay's environment as Fly gives it: the staging config's [env] and the imported secrets, pointed at loopback. */
function relayEnvironment(root: string, secrets: r<Record<string, string>>) {
  const config = Bun.TOML.parse(
    readFileSync(join(repository, STAGING_FILES.relay), "utf8"),
  ) as {
    env: Record<string, string>;
  };
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    ...config.env,
    PORT: "0",
    PRIVATE_PORT: "0",
    PRIVATE_HOST: "127.0.0.1",
    PUBLIC_HOST: "127.0.0.1",
    PUSH_CAPABILITY_PUBLIC_KEY: secrets.PUSH_CAPABILITY_PUBLIC_KEY ?? "",
    FCM_SERVICE_ACCOUNT: secrets.FCM_SERVICE_ACCOUNT ?? "",
    // The remote Turso database is not reachable from here: a local file stands in for it.
    REGISTRATION_DB_URL: pathToFileURL(join(root, "relay.db")).href,
  };
}

afterAll(async () => {
  await Promise.all(relays.map((relay) => relay.stop()));
});

async function workspace() {
  const root = await makeTempDir("deploy-staging-e2e-");
  const owner = join(root, ".secrets");
  mkdirSync(owner, { recursive: true });
  writeFileSync(
    join(owner, "google-fcm-service-account-key.json"),
    JSON.stringify(serviceAccount("http://127.0.0.1:9/token").account, null, 2),
  );
  const settings: Settings = {
    env: STAGING,
    repo: root,
    secretsDir: join(owner, "staging"),
    ownerSecretsDir: owner,
    envFile: join(root, ".env"),
    org: "test-org",
    rev: "HEAD",
    tursoOrg: undefined,
  };
  return { root, settings };
}

/** Runs the relay deploy against the fake account, answering URLs on the relay's origin from a relay started on demand. */
async function deployRelay(
  root: string,
  settings: r<Settings>,
  account: r<Account & { spawn: Spawn }>,
) {
  const lines: string[] = [];
  const requests: string[] = [];
  let relay: Promise<RunningRelay> | undefined;
  const http: Deps["http"] = async (url, init) => {
    relay ??= startRelay(
      relayEnvironment(root, parseEnvFile(account.imported ?? "")),
    );
    const { origin } = await relay;
    requests.push(
      `${init.method} ${new URL(url).pathname.replace(/[0-9a-f-]{36}/, "<id>")}`,
    );
    return fetch(
      url.replace(ORIGIN, origin),
      init as Parameters<typeof fetch>[1],
    );
  };
  const code = await runDeploy({
    args: { dryRun: false, only: "relay", settings },
    spawn: account.spawn,
    http,
    sleep: () => Promise.resolve(),
    print: (line) => lines.push(line),
  });
  return { code, output: lines.join("\n"), requests };
}

const changes = (account: r<Account>) =>
  account.recorded
    .map((entry) => entry.argv.join(" "))
    .filter((line) =>
      /^(fly apps create|turso db create|turso db tokens create|fly ips allocate)/.test(
        line,
      ),
    );

describe("deploying the relay to staging", () => {
  test("a first run creates, secures, deploys and checks it, and a second run changes nothing", async () => {
    const { root, settings } = await workspace();
    const account = fakeAccount();
    const first = await deployRelay(root, settings, account);
    expect(first.output).not.toContain("stopped:");
    expect(first.code).toBe(0);

    // Created: the app, the database in the project's group, a shared IPv4 and an IPv6 address; one token.
    expect(changes(account)).toEqual([
      `fly apps create ${RELAY} --org test-org --yes`,
      `turso db create ${STAGING.databases.relay} --group ${STAGING.tursoGroup} --wait`,
      `turso db tokens create ${STAGING.databases.relay}`,
      `fly ips allocate-v4 --shared --app ${RELAY} --yes`,
      `fly ips allocate-v6 --app ${RELAY}`,
    ]);

    // Secured: owner-only files that hold what the manifest needs, handed to Fly through standard input.
    const relayFile = secretPath(settings.secretsDir, "relay");
    expect(statSync(relayFile).mode & 0o777).toBe(0o600);
    expect(statSync(secretPath(settings.secretsDir, "api")).mode & 0o777).toBe(
      0o600,
    );
    expect(statSync(settings.secretsDir).mode & 0o777).toBe(0o700);
    const held = readSecretFile(relayFile);
    expect(Object.keys(held).sort()).toEqual([
      "FCM_SERVICE_ACCOUNT",
      "PUSH_CAPABILITY_PUBLIC_KEY",
      "REGISTRATION_DB_AUTH_TOKEN",
      "REGISTRATION_DB_URL",
    ]);
    expect(held.REGISTRATION_DB_URL).toBe(
      `libsql://${STAGING.databases.relay}-owner.turso.io`,
    );
    expect(account.imported).toBe(readFileSync(relayFile, "utf8"));
    const imports = account.recorded.filter(
      (entry) => entry.argv[1] === "secrets",
    );
    expect(imports.map((entry) => entry.argv.join(" "))).toEqual([
      `fly secrets import --stage --app ${RELAY}`,
    ]);

    // No secret value appears in anything the script printed.
    const values = [
      ...Object.values(held),
      ...Object.values(readSecretFile(secretPath(settings.secretsDir, "api"))),
    ].filter((value) => value.length >= 8);
    expect(values.length).toBeGreaterThanOrEqual(7);
    for (const value of values) expect(first.output).not.toContain(value);

    // Deployed from a checkout of the commit, labelled with it, scaled to two machines.
    const deploy = account.recorded.find((entry) => entry.argv[1] === "deploy");
    expect(deploy?.argv).toContain("stg-0123456789ab");
    expect(deploy?.argv).toContain(
      "deploy/rendered/notification-relay.fly.toml",
    );
    // What it deployed is the committed staging config, but for the leading comment.
    const body = (text: string) => text.replace(/^(?:#.*\n)+\n?/, "");
    expect(body(account.deployed ?? "")).toBe(
      body(readFileSync(join(repository, STAGING_FILES.relay), "utf8")),
    );
    expect(deploy?.cwd).not.toBe(root);
    expect(
      account.recorded.some(
        (entry) =>
          entry.argv.join(" ") === `fly scale count 2 --app ${RELAY} --yes`,
      ),
    ).toBe(true);

    // Checked from outside Fly, and the test registration is revoked again.
    expect(first.requests).toEqual([
      "GET /health",
      "POST /v2/registrations",
      "DELETE /v2/registrations/<id>",
    ]);

    // A second run: the app, database, token and addresses exist, so only the deploy, the scale and the checks run.
    const before = readFileSync(relayFile, "utf8");
    account.recorded.length = 0;
    const second = await deployRelay(root, settings, account);
    expect(second.code).toBe(0);
    expect(changes(account)).toEqual([]);
    expect(readFileSync(relayFile, "utf8")).toBe(before);
    expect(account.tokens).toBe(1);
    expect(account.recorded.some((entry) => entry.argv[1] === "deploy")).toBe(
      true,
    );
    expect(second.output).toContain("exists");
  });

  test("every command it ran named a staging app or database, or only listed the account", async () => {
    const { root, settings } = await workspace();
    const account = fakeAccount();
    expect((await deployRelay(root, settings, account)).code).toBe(0);
    for (const { argv } of account.recorded) {
      const line = argv.join(" ");
      if (!/^(fly|turso) /.test(line)) continue;
      expect(
        /^(fly apps list|turso db list|fly machine list|fly ips list)/.test(
          line,
        ) || line.includes("telephone-computer-staging-"),
      ).toBe(true);
      for (const name of line.match(/telephone-computer[a-z0-9-]*/g) ?? [])
        expect(
          name === STAGING.tursoGroup ||
            name.startsWith("telephone-computer-staging-"),
        ).toBe(true);
    }
  });

  test("stops at the first failing step and runs nothing after it", async () => {
    const { root, settings } = await workspace();
    const account = fakeAccount();
    account.failOn = "fly apps create";
    const run = await deployRelay(root, settings, account);
    expect(run.code).toBe(1);
    expect(run.output).toContain("stopped: fly apps create");
    expect(account.recorded.map((entry) => entry.argv[0])).toEqual([
      "fly",
      "fly",
    ]);
    expect(run.requests).toEqual([]);
  });
});

describe("the registration check", () => {
  test("fails with the relay's answer when it holds a different public key than the API signs with", async () => {
    const { root, settings } = await workspace();
    generateSecrets(settings.secretsDir);
    const relay = await startRelay(
      relayEnvironment(root, {
        PUSH_CAPABILITY_PUBLIC_KEY: capabilityKeys().publicKey,
        FCM_SERVICE_ACCOUNT: JSON.stringify(
          serviceAccount("http://127.0.0.1:9/token").account,
        ),
      }),
    );
    const deps: Deps = {
      x: createRunner({
        env: STAGING,
        dryRun: false,
        repo: root,
        spawn: () => Promise.reject(new Error("no command")),
        print: () => undefined,
        secrets: () => [],
      }),
      settings,
      http: (url, init) =>
        fetch(
          url.replace(ORIGIN, relay.origin),
          init as Parameters<typeof fetch>[1],
        ),
    };
    await expect(registrationRoundTrip(deps)).rejects.toThrow(
      "registration answered unauthenticated",
    );
  });

  test("the machine check names what is wrong with a machine", async () => {
    const { root, settings } = await workspace();
    const spawn: Spawn = () =>
      Promise.resolve(
        ok(
          JSON.stringify([
            {
              id: "m1",
              state: "started",
              region: STAGING.region,
              checks: [{ status: "passing" }],
            },
            {
              id: "m2",
              state: "stopped",
              region: "sin",
              checks: [{ status: "critical" }],
            },
          ]),
        ),
      );
    const deps: Deps = {
      x: createRunner({
        env: STAGING,
        dryRun: false,
        repo: root,
        spawn,
        print: () => undefined,
        secrets: () => [],
      }),
      settings,
      http: () => Promise.reject(new Error("no request")),
      sleep: () => Promise.resolve(),
    };
    await expect(checkMachines(deps, RELAY, 2)).rejects.toThrow(
      "m2 is stopped; m2 is in sin; m2 has a check critical",
    );
    rmSync(root, { recursive: true, force: true });
  });
});
