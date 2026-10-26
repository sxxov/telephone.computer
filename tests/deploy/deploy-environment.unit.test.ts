import { describe, expect, test } from "bun:test";
import { cpSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { writeRenderedConfigs } from "../../scripts/deploy/backend/configs";
import { createRunner, type Command } from "../../scripts/deploy/backend/exec";
import {
  PRODUCTION,
  STAGING,
  STAGING_TARGETS,
  type Environment,
  type StagingTarget,
} from "../../scripts/deploy/backend/names";
import { runDeploy } from "../../scripts/deploy/backend/run";
import {
  FLY_FILES,
  FlyConfig,
  STAGING_FILES,
  root,
} from "../support/deploy-files";
import { makeTempDir } from "../support/tmp";

// The deploy engine on an environment other than the fixed staging one: production under its default names, and an
// owner's own names and domains. Its commands name only that environment's apps and databases, and its Fly configs
// are rendered from deploy/fly with exactly those names.

const CUSTOM: Environment = {
  kind: "production",
  apps: { api: "tc-api", relay: "tc-push", workers: "tc-jobs" },
  databases: { control: "tc-control", relay: "tc-registrations" },
  tursoGroup: "tc-group",
  region: "iad",
  origins: {
    api: "https://api.example.com",
    relay: "https://push.example.com",
  },
};

async function dryRun(env: r<Environment>): Promise<string[]> {
  const lines: string[] = [];
  const code = await runDeploy({
    args: {
      dryRun: true,
      only: undefined,
      settings: {
        env,
        repo: "/repo",
        secretsDir: "/repo/.secrets/production",
        ownerSecretsDir: "/repo/.secrets",
        envFile: "/repo/.env",
        org: "owner-org",
        rev: "HEAD",
        tursoOrg: "owner-turso",
      },
    },
    spawn: () => Promise.reject(new Error("a dry run must not run a command")),
    http: () => Promise.reject(new Error("a dry run must not call a URL")),
    print: (line) => lines.push(...line.split("\n")),
  });
  expect(code).toBe(0);
  return lines;
}

const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("a production deploy", () => {
  test("names only production's apps, databases and group, and deploys its rendered configs", async () => {
    const output = (await dryRun(PRODUCTION)).join("\n");
    expect(output).toContain(
      "apps: telephone-computer-api, telephone-computer-relay, telephone-computer-workers",
    );
    expect(output).toContain(
      "fly deploy --config deploy/rendered/api.fly.toml --app telephone-computer-api",
    );
    expect(output).toContain("--image-label prod-<commit>");
    expect(output).toContain(
      "turso db create telephone-computer-control --group production --wait",
    );
    expect(output).not.toContain("staging");
  });

  test("with the owner's own names, every command names one of them", async () => {
    const output = await dryRun(CUSTOM);
    const commands = output.filter((line) => /^ {2}(read|change)\s/.test(line));
    expect(commands.length).toBeGreaterThan(10);
    const owned = [
      ...Object.values(CUSTOM.apps),
      ...Object.values(CUSTOM.databases),
    ];
    for (const line of commands)
      expect(
        /fly apps list|fly auth token|turso db list --group tc-group/.test(
          line,
        ) || owned.some((name) => line.includes(` ${name}`)),
      ).toBe(true);
    expect(output.join("\n")).not.toMatch(/telephone-computer/);
  });

  test("refuses another environment's app or database, whatever the command", async () => {
    const ran: string[] = [];
    const runner = createRunner({
      env: PRODUCTION,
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
      {
        effect: "change",
        argv: ["fly", "apps", "create", STAGING.apps.api, "--org", "o"],
        target: { kind: "app", name: STAGING.apps.api },
      },
      {
        effect: "change",
        argv: ["fly", "scale", "count", "0", "--app", STAGING.apps.relay],
        target: { kind: "app", name: PRODUCTION.apps.relay },
      },
      {
        effect: "change",
        argv: ["turso", "db", "create", "telephone-computer"],
        target: { kind: "database", name: "telephone-computer" },
      },
    ];
    for (const command of refused)
      await expect(runner.run(command)).rejects.toThrow(/refusing/);
    expect(ran).toEqual([]);
  });
});

/** The configs a deploy renders into its checkout (a copy of deploy/fly), read by target. */
async function rendered(env: r<Environment>) {
  const checkout = await makeTempDir("deploy-render-");
  cpSync(join(root, "deploy/fly"), join(checkout, "deploy/fly"), {
    recursive: true,
  });
  const written = writeRenderedConfigs(checkout, env);
  return (target: StagingTarget) => {
    const path = `deploy/rendered/${basename(FLY_FILES[target])}`;
    expect(written).toContain(path);
    return readFileSync(join(checkout, path), "utf8");
  };
}

describe("rendered Fly configs", () => {
  test("staging renders to exactly the committed staging files' body", async () => {
    const body = (text: string) => text.replace(/^(?:#.*\n)+\n?/, "");
    const config = await rendered(STAGING);
    for (const target of STAGING_TARGETS)
      expect(body(config(target))).toBe(body(read(STAGING_FILES[target])));
  });

  test("the owner's names, region, domains and Sentry environment reach every place they appear", async () => {
    const config = await rendered(CUSTOM);
    const [api, relay, workers] = [
      config("api"),
      config("relay"),
      config("workers"),
    ];
    for (const text of [api, relay, workers]) {
      expect(text).not.toContain("telephone-computer-");
      expect(text).toContain('primary_region = "iad"');
    }
    expect(api).toContain('app = "tc-api"');
    expect(api).toContain('AUTH_BASE_URL = "https://api.example.com"');
    expect(api).toContain('API_PRIVATE_URL = "http://tc-api.internal:8081"');
    expect(api).toContain(
      'NOTIFICATION_RELAY_URL = "http://tc-push.internal:8080"',
    );
    expect(api).toContain('SENTRY_ENVIRONMENT = "production"');
    expect(relay).toContain('PUBLIC_ORIGIN = "https://push.example.com"');
    expect(workers).toContain('app = "tc-jobs"');
    expect(workers).toContain("--build-only");
  });

  test("a rendered config still follows the fly.toml reference", async () => {
    const config = await rendered({ ...CUSTOM, region: STAGING.region });
    for (const target of STAGING_TARGETS)
      expect(() =>
        FlyConfig.assert(Bun.TOML.parse(config(target))),
      ).not.toThrow();
  });
});
