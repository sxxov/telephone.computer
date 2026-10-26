import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDeployArgs } from "../../scripts/deploy/backend/args";
import {
  flyAppsCreate,
  flyDeploy,
  flySecretsImport,
  tursoDbCreate,
} from "../../scripts/deploy/backend/commands";
import { createRunner, type Command } from "../../scripts/deploy/backend/exec";
import {
  STAGING,
  STAGING_TARGETS,
  type StagingTarget,
  guardName,
} from "../../scripts/deploy/backend/names";
import { runDeploy } from "../../scripts/deploy/backend/run";
import {
  GENERATED_SECRETS,
  SECRET_FILES,
  checkImportable,
  generateSecrets,
  readSecretFile,
  redact,
  secretPath,
  writeSecretEntries,
} from "../../scripts/deploy/backend/secrets";
import type { Settings } from "../../scripts/deploy/backend/steps";
import { planSteps } from "../../scripts/deploy/backend/targets";
import { createPrivateKey, createPublicKey } from "node:crypto";
import type { Deps } from "../../scripts/deploy/backend/steps";
import { SECRETS_MANIFEST } from "../../scripts/secrets-manifest";
import type { ManifestRow } from "../../scripts/secrets-manifest/types";
import { STAGING_FILES, flyConfig } from "../support/deploy-files";
import { makeTempDir } from "../support/tmp";

const SETTINGS: Settings = {
  env: STAGING,
  repo: "/repo",
  secretsDir: "/repo/.secrets/staging",
  ownerSecretsDir: "/repo/.secrets",
  envFile: "/repo/.env",
  org: "test-org",
  rev: "HEAD",
  tursoOrg: "test-turso-org",
};

/** The lines a dry run prints for its commands and actions, as `effect: text`. */
async function dryRun(only: StagingTarget | undefined): Promise<string[]> {
  const lines: string[] = [];
  const code = await runDeploy({
    args: { dryRun: true, only, settings: SETTINGS },
    spawn: () => Promise.reject(new Error("a dry run must not run a command")),
    http: () => Promise.reject(new Error("a dry run must not call a URL")),
    print: (line) => lines.push(...line.split("\n")),
  });
  expect(code).toBe(0);
  return lines
    .map((line) => /^ {2}(read|local|check|change)\s+(.*)$/.exec(line))
    .flatMap((match) => (match === null ? [] : [`${match[1]}: ${match[2]}`]));
}

const RELAY = STAGING.apps.relay;
const RELAY_ORIGIN = `https://${RELAY}.fly.dev`;

/** Dependencies for running one step for real: a runner whose commands are recorded, not run. */
function realDeps(secretsDir = SETTINGS.secretsDir) {
  const ran: string[][] = [];
  const x = createRunner({
    env: STAGING,
    dryRun: false,
    repo: SETTINGS.repo,
    spawn: (command) => {
      ran.push([...command.argv]);
      return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
    },
    print: () => undefined,
    secrets: () => [],
  });
  const deps: Deps = {
    x,
    settings: { ...SETTINGS, secretsDir },
    http: () => Promise.reject(new Error("no request")),
  };
  return { deps, ran };
}

describe("dry run", () => {
  test("--only relay lists exactly the expected commands, in order", async () => {
    expect(await dryRun("relay")).toEqual([
      "read: fly apps list --json",
      `change: fly apps create ${RELAY} --org test-org --yes`,
      `read: turso db list --group ${STAGING.tursoGroup}`,
      `change: turso db create ${STAGING.databases.relay} --group ${STAGING.tursoGroup} --wait`,
      `read: turso db show ${STAGING.databases.relay} --url`,
      `change: turso db tokens create ${STAGING.databases.relay}`,
      "local: write REGISTRATION_DB_URL, REGISTRATION_DB_AUTH_TOKEN to .secrets/staging/relay.env (mode 0600)",
      "local: generate the missing ones of api.env: AUTH_SECRET, JOB_CAPABILITY_SECRET, PUSH_CAPABILITY_SIGNING_KEY; relay.env: PUSH_CAPABILITY_PUBLIC_KEY (mode 0600, values never printed)",
      "local: read .secrets/google-fcm-service-account-key.json and write FCM_SERVICE_ACCOUNT to .secrets/staging/relay.env as one line (mode 0600)",
      "local: require 4 keys in .secrets/staging/relay.env",
      "local: check .secrets/staging/relay.env imports cleanly",
      `change: fly secrets import --stage --app ${RELAY} < .secrets/staging/relay.env`,
      `read: fly ips list --app ${RELAY} --json`,
      `change: fly ips allocate-v4 --shared --app ${RELAY} --yes`,
      `change: fly ips allocate-v6 --app ${RELAY}`,
      "local: git rev-parse --verify 'HEAD^{commit}'",
      "local: make a temporary directory",
      "local: git archive --format=tar --output <checkout>.tar <commit>",
      "local: tar -xf <checkout>.tar -C <checkout>",
      "local: render the staging Fly configs into deploy/rendered/ of the checkout",
      `change: fly deploy --config deploy/rendered/notification-relay.fly.toml --app ${RELAY} --remote-only --no-public-ips --yes --image-label stg-<commit> [in <checkout>]`,
      `read: fly machine list --app ${RELAY} --json`,
      `change: fly machine clone <machine> --region ${STAGING.region} --app ${RELAY}`,
      `change: fly machine destroy <machine> --force --app ${RELAY}`,
      `change: fly scale count 2 --app ${RELAY} --yes`,
      `read: fly machine list --app ${RELAY} --json`,
      `check: GET ${RELAY_ORIGIN}/health (expects {"kind":"healthy"})`,
      `check: POST ${RELAY_ORIGIN}/v2/registrations (an fcm registration under a capability signed with the API's staging key)`,
      `check: DELETE ${RELAY_ORIGIN}/v2/registrations/<id> (revokes it with its manage token)`,
    ]);
  });

  test("touches no file and starts no process", async () => {
    const root = await makeTempDir("deploy-staging-dry-");
    const lines: string[] = [];
    const settings = {
      ...SETTINGS,
      repo: root,
      secretsDir: join(root, ".secrets/staging"),
    };
    await runDeploy({
      args: { dryRun: true, only: undefined, settings },
      spawn: () => Promise.reject(new Error("no command")),
      http: () => Promise.reject(new Error("no request")),
      print: (line) => lines.push(line),
    });
    expect(existsSync(join(root, ".secrets"))).toBe(false);
    expect(lines.join("\n")).toContain("dry run complete");
  });

  test.each([undefined, ...STAGING_TARGETS])(
    "%s: every name it uses is a staging name, and every fly or turso command names its target",
    async (only) => {
      const commands = await dryRun(only);
      expect(commands.length).toBeGreaterThan(10);
      const names = commands.join("\n").match(/telephone-computer[a-z0-9-]*/g);
      for (const name of new Set(names))
        if (name !== STAGING.tursoGroup)
          expect(guardName(STAGING, name)).toBe(name);
      for (const command of commands.filter((line) =>
        /^(read|change|local): (fly|turso) /.test(line),
      )) {
        const listing = /: (fly apps list|turso db list|fly auth token)/.test(
          command,
        );
        expect(listing || /telephone-computer-staging-/.test(command)).toBe(
          true,
        );
      }
    },
  );

  test("the default order is relay, workers, api, and a step shared between apps appears once", async () => {
    const names = planSteps(STAGING, undefined).map((step) => step.name);
    expect(names.filter((name) => name === "secrets/generate")).toHaveLength(1);
    expect(names.filter((name) => name === "checkout")).toHaveLength(1);
    const first = (prefix: string) =>
      names.findIndex((name) => name.startsWith(prefix));
    expect(first("relay/")).toBeLessThan(first("workers/"));
    expect(first("workers/")).toBeLessThan(first("api/"));
    expect(planSteps(STAGING, "workers").map((step) => step.name)).toEqual([
      "workers/create-app",
      "checkout",
      "workers/build-image",
      "workers/pin-image",
      "workers/deploy-token",
    ]);
  });

  test("--only workers lists exactly the expected commands, with no Docker", async () => {
    const WORKERS = STAGING.apps.workers;
    const commands = await dryRun("workers");
    expect(commands).toEqual([
      "read: fly apps list --json",
      `change: fly apps create ${WORKERS} --org test-org --yes`,
      "local: git rev-parse --verify 'HEAD^{commit}'",
      "local: make a temporary directory",
      "local: git archive --format=tar --output <checkout>.tar <commit>",
      "local: tar -xf <checkout>.tar -C <checkout>",
      "local: render the staging Fly configs into deploy/rendered/ of the checkout",
      "read: fly auth token",
      `read: HEAD https://registry.fly.io/v2/${WORKERS}/manifests/w-<commit> (is w-<commit> already built? a 404 says no; authorized with \`fly auth token\`, which is never printed or stored)`,
      `change: fly deploy --config deploy/rendered/ingest-worker.fly.toml --app ${WORKERS} --remote-only --build-only --push --image-label w-<commit> [in <checkout>]`,
      "read: fly auth token",
      `read: HEAD https://registry.fly.io/v2/${WORKERS}/manifests/w-<commit> (the digest is Docker-Content-Digest; a 404 is retried 5 times over about 30 s; authorized with \`fly auth token\`, which is never printed or stored)`,
      "local: write WORKER_IMAGE, FLY_WORKER_APP to .secrets/staging/api.env (mode 0600)",
      `change: fly tokens create deploy --app ${WORKERS} --name api-machine-manager --expiry 8760h`,
      "local: write FLY_API_TOKEN to .secrets/staging/api.env (mode 0600)",
    ]);
    // The image is built and pushed, never deployed, and no machine is scaled.
    const builds = commands.filter((line) => /: fly deploy /.test(line));
    expect(builds).toHaveLength(1);
    expect(builds[0]).toContain("--build-only");
    expect(builds[0]).toContain("--push");
    expect(
      commands.some((line) =>
        /docker|fly scale/i.test(line.replace(/Docker-Content-Digest/g, "")),
      ),
    ).toBe(false);
  });
});

describe("name guard", () => {
  test("accepts the staging names and refuses everything else", () => {
    for (const name of [
      ...Object.values(STAGING.apps),
      ...Object.values(STAGING.databases),
    ])
      expect(guardName(STAGING, name)).toBe(name);
    for (const name of [
      "telephone-computer",
      "telephone-computer-api",
      "telephone-computer-relay",
      "telephone-computer-staging",
      "telephone-computer-staging-",
      "telephone-computer-stagingx",
      "telephone-computer-staging-API",
      "telephone-computer-staging-a b",
      "out-of-pitch",
      "the-fame",
      "fly-builder-snowy-sky-123",
      "",
      `telephone-computer-staging-${"a".repeat(60)}`,
    ])
      expect(() => guardName(STAGING, name)).toThrow(/refusing/);
  });

  test("refuses a command whose target or argument is not a staging name, before it runs", async () => {
    const ran: string[] = [];
    const runner = createRunner({
      env: STAGING,
      dryRun: false,
      repo: "/repo",
      spawn: (command) => {
        ran.push(command.argv.join(" "));
        return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
      },
      print: () => undefined,
      secrets: () => [],
    });
    const refused: Command[] = [
      flyAppsCreate("telephone-computer-api", "org"),
      flyAppsCreate("telephone-computer", "org"),
      flyDeploy("telephone-computer", "deploy/fly/api.fly.toml", "stg-abc"),
      flySecretsImport("telephone-computer-api", ".secrets/staging/api.env"),
      tursoDbCreate("telephone-computer-control", STAGING.tursoGroup),
      tursoDbCreate("the-fame", STAGING.tursoGroup),
      // A staging target does not excuse another app named in the arguments.
      {
        effect: "change",
        argv: ["fly", "scale", "count", "0", "--app", "telephone-computer-api"],
        target: { kind: "app", name: STAGING.apps.api },
      },
      // An unguarded change is refused outright.
      { effect: "change", argv: ["fly", "apps", "destroy", "x", "--yes"] },
      { effect: "local", argv: ["fly", "apps", "destroy", "x", "--yes"] },
      // Docker is no longer part of the deploy: its login to Fly's registry is refused like any other untargeted command.
      { effect: "local", argv: ["fly", "auth", "docker"] },
      {
        effect: "read",
        argv: ["docker", "buildx", "imagetools", "inspect", "x"],
      },
      { effect: "read", argv: ["fly", "auth", "login"] },
      { effect: "local", argv: ["turso", "db", "destroy", "x", "--yes"] },
      { effect: "read", argv: ["fly", "status", "--app", STAGING.apps.api] },
    ];
    for (const command of refused)
      await expect(runner.run(command)).rejects.toThrow(/refusing/);
    expect(ran).toEqual([]);
  });

  test("does not mistake the owner's organization for an app, whatever its name", async () => {
    const { deps, ran } = realDeps();
    await deps.x.run(
      flyAppsCreate(STAGING.apps.relay, "telephone-computer-inc"),
    );
    expect(ran).toEqual([
      [
        "fly",
        "apps",
        "create",
        STAGING.apps.relay,
        "--org",
        "telephone-computer-inc",
        "--yes",
      ],
    ]);
  });

  test("allows the two account listings, the group name and local git work", async () => {
    const { deps, ran } = realDeps();
    for (const command of [
      { effect: "read", argv: ["fly", "apps", "list", "--json"] },
      { effect: "read", argv: ["fly", "auth", "token"] },
      {
        effect: "read",
        argv: ["turso", "db", "list", "--group", STAGING.tursoGroup],
      },
      tursoDbCreate(STAGING.databases.relay, STAGING.tursoGroup),
      { effect: "local", argv: ["git", "rev-parse", "HEAD"] },
    ] satisfies Command[])
      await deps.x.run(command);
    expect(ran).toHaveLength(5);
  });
});

describe("arguments", () => {
  test("need --org and a known --only, and reject unknown flags", () => {
    expect(parseDeployArgs([], "/repo")).toMatchObject({ kind: "usage" });
    expect(
      parseDeployArgs(["--org", "o", "--only", "production"], "/repo"),
    ).toMatchObject({ kind: "usage" });
    expect(parseDeployArgs(["--org", "o", "--destroy"], "/repo")).toMatchObject(
      { kind: "usage" },
    );
    expect(parseDeployArgs(["--write-configs"], "/repo")).toEqual({
      kind: "write-configs",
    });
    const parsed = parseDeployArgs(
      ["--org", "o", "--only", "relay", "--dry-run", "--commit", "abc123"],
      "/repo",
    );
    expect(parsed).toMatchObject({
      kind: "deploy",
      args: {
        dryRun: true,
        only: "relay",
        settings: { org: "o", rev: "abc123" },
      },
    });
  });
});

describe("secrets", () => {
  test("generation writes owner-only files, keeps what exists and returns names only", async () => {
    const dir = join(await makeTempDir("deploy-staging-secrets-"), "staging");
    const created = generateSecrets(dir);
    expect(created).toEqual({
      api: [
        "AUTH_SECRET",
        "JOB_CAPABILITY_SECRET",
        "PUSH_CAPABILITY_SIGNING_KEY",
      ],
      relay: ["PUSH_CAPABILITY_PUBLIC_KEY"],
    });
    for (const file of ["api", "relay"] as const) {
      const path = secretPath(dir, file);
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    const api = readSecretFile(secretPath(dir, "api"));
    const relay = readSecretFile(secretPath(dir, "relay"));
    expect(Buffer.from(api.AUTH_SECRET ?? "", "base64").length).toBe(48);
    expect(api.JOB_CAPABILITY_SECRET).toMatch(/^[0-9a-f]{64}$/);
    // The relay's public key is the pair of the API's signing key.
    expect(relay.PUSH_CAPABILITY_PUBLIC_KEY).toBe(
      createPublicKey(
        createPrivateKey({
          key: Buffer.from(api.PUSH_CAPABILITY_SIGNING_KEY ?? "", "base64"),
          format: "der",
          type: "pkcs8",
        }),
      )
        .export({ format: "der", type: "spki" })
        .toString("base64"),
    );
    // A second run changes nothing.
    const before = readFileSync(secretPath(dir, "api"), "utf8");
    expect(generateSecrets(dir)).toEqual({ api: [], relay: [] });
    expect(readFileSync(secretPath(dir, "api"), "utf8")).toBe(before);
  });

  test("a public key that does not pair with the signing key is refused, without printing either", async () => {
    const dir = join(await makeTempDir("deploy-staging-secrets-"), "staging");
    generateSecrets(dir);
    const other = await makeTempDir("deploy-staging-other-");
    generateSecrets(other);
    const wrong = readSecretFile(
      secretPath(other, "relay"),
    ).PUSH_CAPABILITY_PUBLIC_KEY;
    writeSecretEntries(
      secretPath(dir, "relay"),
      { PUSH_CAPABILITY_PUBLIC_KEY: wrong ?? "" },
      true,
    );
    expect(() => generateSecrets(dir)).toThrow(
      "PUSH_CAPABILITY_PUBLIC_KEY does not match PUSH_CAPABILITY_SIGNING_KEY",
    );
  });

  test("entries are added without replacing, replaced on request, and refused when `fly secrets import` would mangle them", async () => {
    const dir = await makeTempDir("deploy-staging-secrets-");
    const path = join(dir, "x", "relay.env");
    expect(writeSecretEntries(path, { A: "one", B: "two" })).toEqual([
      "A",
      "B",
    ]);
    expect(writeSecretEntries(path, { A: "changed", C: "three" })).toEqual([
      "C",
    ]);
    expect(readSecretFile(path)).toEqual({ A: "one", B: "two", C: "three" });
    expect(writeSecretEntries(path, { A: "changed" }, true)).toEqual(["A"]);
    // A replaced key keeps its place in the file.
    expect(readFileSync(path, "utf8")).toBe("A=changed\nB=two\nC=three\n");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    for (const value of ["", "a#b", '"quoted"', "two\nlines", " padded"])
      expect(() => writeSecretEntries(path, { BAD: value })).toThrow(
        /BAD cannot be passed/,
      );
    // The error names the key, never the value.
    expect(() =>
      writeSecretEntries(path, { BAD: "a#secret-value" }),
    ).not.toThrow(/secret-value/);
    expect(() => checkImportable(path)).not.toThrow();
  });

  test("redaction replaces every secret value in error text", () => {
    expect(
      redact("token tok-123456789 and key-abcdefghi failed", [
        "tok-123456789",
        "key-abcdefghi",
      ]),
    ).toBe("token *** and *** failed");
  });

  test("a failed command's error shows its stderr with secret values replaced", async () => {
    const runner = createRunner({
      env: STAGING,
      dryRun: false,
      repo: "/repo",
      spawn: () =>
        Promise.resolve({
          exitCode: 3,
          stdout: "stdout-never-shown",
          stderr: "bad line AUTH_SECRET=super-secret-value\n",
        }),
      print: () => undefined,
      secrets: () => ["super-secret-value"],
    });
    const error = await runner
      .run(flySecretsImport(RELAY, ".secrets/staging/relay.env"))
      .then(
        () => undefined,
        (reason: unknown) => reason as Error,
      );
    expect(error?.message).toContain("failed (exit 3)");
    expect(error?.message).toContain("AUTH_SECRET=***");
    expect(error?.message).not.toContain("super-secret-value");
    expect(error?.message).not.toContain("stdout-never-shown");
  });
});

describe("the manifest", () => {
  const manifest: Readonly<Record<string, readonly ManifestRow[]>> =
    SECRETS_MANIFEST;
  const rows = (section: string) => manifest[section] ?? [];

  test("the generated secrets are exactly the keys the manifest marks `generated`", async () => {
    const fileOf = {
      "@server/api": "api",
      "@server/notification-relay": "relay",
    } as const;
    const created = generateSecrets(
      join(await makeTempDir("deploy-staging-generated-"), "staging"),
    );
    for (const [section, file] of Object.entries(fileOf)) {
      const marked = rows(section)
        .filter((row) => row.source === "generated")
        .map((row) => row.key)
        .sort();
      expect(
        GENERATED_SECRETS.filter((secret) => secret.file === file)
          .map((secret): string => secret.key)
          .sort(),
      ).toEqual(marked);
      // Generation itself makes exactly those keys, not only the table that summarizes them.
      expect([...created[file]].sort()).toEqual(marked);
    }
    expect(Object.keys(SECRET_FILES).sort()).toEqual(["api", "relay"]);
  });

  test.each([
    ["relay", "@server/notification-relay", ["FCM_SERVICE_ACCOUNT"]],
    ["api", "@server/api", []],
  ] as const)(
    "%s/set-secrets requires exactly the manifest's fly-secret keys before it sets anything",
    async (target, section, extra) => {
      const keys = [
        ...rows(section)
          .filter((row) => row.where === "fly-secret")
          .map((row) => row.key),
        ...extra,
      ];
      const step = planSteps(STAGING, target).find(
        (candidate) => candidate.name === `${target}/set-secrets`,
      );
      if (step === undefined) throw new Error("no set-secrets step");
      const file = target === "api" ? "api" : "relay";
      for (const omitted of [undefined, ...keys]) {
        const dir = await makeTempDir("deploy-staging-required-");
        writeSecretEntries(
          secretPath(dir, file),
          Object.fromEntries(
            keys
              .filter((key) => key !== omitted)
              .map((key) => [key, `value-of-${key}`]),
          ),
        );
        const { deps, ran } = realDeps(dir);
        if (omitted === undefined) {
          await step.run(deps);
          expect(ran.map((argv) => argv.slice(0, 3).join(" "))).toEqual([
            "fly secrets import",
          ]);
        } else {
          await expect(step.run(deps)).rejects.toThrow(`lacks ${omitted}`);
          expect(ran).toEqual([]);
        }
      }
    },
  );

  test("the scale steps ask for the machines the staging configs keep running", async () => {
    for (const target of ["relay", "api"] as const) {
      const step = planSteps(STAGING, target).find(
        (candidate) => candidate.name === `${target}/scale`,
      );
      const { deps, ran } = realDeps();
      await step?.run(deps);
      const config = flyConfig(STAGING_FILES[target]);
      expect(ran).toEqual([
        [
          "fly",
          "scale",
          "count",
          String(config.http_service?.min_machines_running),
          "--app",
          STAGING.apps[target],
          "--yes",
        ],
      ]);
    }
  });
});
