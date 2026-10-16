import { type } from "arktype";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { environmentKeys } from "../../scripts/guard-ast.js";

export const root = fileURLToPath(new URL("../..", import.meta.url));

export function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

/** The server apps that own an ArkType `Env` schema, with the keys it reads. */
export type AppKeys = { section: string; source: string; keys: string[] };

export function serverApps(): AppKeys[] {
  const server = join(root, "packages/server");
  return readdirSync(server, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/server/${entry.name}/src/env.ts`)
    .filter((path) => existsSync(join(root, path)))
    .map((path) => {
      const found = environmentKeys(path, read(path));
      if (found.invalid) throw new Error(`${path}: key access is not static`);
      return {
        section: `@server/${path.split("/")[2]}`,
        source: path,
        keys: found.keys,
      };
    });
}

export const WHERE_SET = [
  "toml",
  "fly-secret",
  "fly-secret-optional",
  "machine-manager",
  "image",
  "default",
  "local-only",
] as const;
export const SOURCES = [
  "owner",
  "generated",
  "derived",
  "turso",
  "fly",
] as const;
export type WhereSet = (typeof WHERE_SET)[number];

export type ManifestRow = {
  key: string;
  where: string;
  secret: string;
  source: string;
  purpose: string;
};

/** The manifest's tables, one list of rows per `## @server/<app>` section. */
export function parseManifest(text: string): Map<string, ManifestRow[]> {
  const sections = new Map<string, ManifestRow[]>();
  let current = "";
  for (const line of text.split(/\r?\n/)) {
    const heading = /^## (@server\/[a-z-]+)\s*$/.exec(line);
    if (heading?.[1] !== undefined) {
      current = heading[1];
      sections.set(current, []);
      continue;
    }
    const cells = /^\| `([A-Za-z_][A-Za-z0-9_]*)` \|(.*)\|$/.exec(line);
    if (current === "" || cells?.[1] === undefined) continue;
    const rest = (cells[2] ?? "").split("|").map((cell) => cell.trim());
    const [where = "", secret = "", source = "", ...purpose] = rest;
    sections.get(current)?.push({
      key: cells[1],
      where,
      secret,
      source,
      purpose: purpose.join("|"),
    });
  }
  return sections;
}

const Duration = type(/^\d+(?:ms|s|m|h)$/);
const Check = type({
  "+": "reject",
  method: "'GET'",
  path: /^\/[a-z]+$/,
  grace_period: Duration,
  interval: Duration,
  timeout: Duration,
});
const FlyConcurrency = type({
  "+": "reject",
  type: "'connections' | 'requests'",
  soft_limit: "number.integer > 0",
  hard_limit: "number.integer > 0",
}).narrow((value) => value.soft_limit <= value.hard_limit);
const HttpService = type({
  "+": "reject",
  internal_port: "1 <= number.integer <= 65535",
  force_https: "boolean",
  auto_stop_machines: "'off' | 'stop' | 'suspend'",
  auto_start_machines: "boolean",
  min_machines_running: "number.integer >= 0",
  concurrency: FlyConcurrency,
  checks: Check.array().atLeastLength(1),
});
const Vm = type({
  "+": "reject",
  size: "'shared-cpu-1x'",
  memory: /^\d+(?:mb|gb)$/,
});

/**
 * The part of the fly.toml reference these files use (docs.fly.io/reference/configuration):
 * unknown keys are rejected, as `fly config validate --strict` does, because the Fly CLI
 * validates against the platform and so needs a login.
 */
export const FlyConfig = type({
  "+": "reject",
  app: /^[a-z0-9][a-z0-9-]{0,62}$/,
  primary_region: "'sin'",
  "kill_signal?": "'SIGTERM'",
  "kill_timeout?": "1 <= number.integer <= 300",
  build: { "+": "reject", "build-target": "string > 0" },
  "deploy?": {
    "+": "reject",
    release_command: "string > 0",
    strategy: "'rolling' | 'immediate' | 'canary' | 'bluegreen'",
  },
  "env?": { "[string]": "string" },
  "http_service?": HttpService,
  "vm?": Vm.array().atLeastLength(1),
});
export type FlyConfig = typeof FlyConfig.infer;

export const FLY_FILES = {
  api: "deploy/fly/api.fly.toml",
  relay: "deploy/fly/notification-relay.fly.toml",
  workers: "deploy/fly/ingest-worker.fly.toml",
} as const;

export function flyConfig(path: string): FlyConfig {
  return FlyConfig.assert(Bun.TOML.parse(read(path)));
}

/** The `[env]` keys of one Fly config, as a sorted list. */
export function tomlKeys(config: r<FlyConfig>): string[] {
  return Object.keys(config.env ?? {}).sort();
}

/** The stage names of the repository Dockerfile, each with the instructions of its stage. */
export function dockerStages(): Map<string, string> {
  const stages = new Map<string, string>();
  let name = "";
  for (const line of read("Dockerfile").split(/\r?\n/)) {
    const from = /^FROM\s+\S+\s+AS\s+([a-z-]+)\s*$/.exec(line);
    if (from?.[1] !== undefined) {
      name = from[1];
      stages.set(name, "");
    } else if (name !== "")
      stages.set(name, `${stages.get(name) ?? ""}${line}\n`);
  }
  return stages;
}
