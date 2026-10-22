import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { STAGING, type Environment, type StagingTarget } from "./names";

// Every environment's Fly configs are rendered from the production ones in deploy/fly/ by a fixed set of text
// substitutions, so they cannot drift. The staging files are also committed, so `fly config validate` and a reviewer
// can read exactly what staging runs; tests/deploy renders them again and compares. A deploy renders the configs of
// its environment into the checkout it builds from.

const PRODUCTION_FILES = {
  api: "deploy/fly/api.fly.toml",
  relay: "deploy/fly/notification-relay.fly.toml",
  workers: "deploy/fly/ingest-worker.fly.toml",
} as const satisfies Record<StagingTarget, string>;

const STAGING_FILES = {
  api: "deploy/staging/api.fly.toml",
  relay: "deploy/staging/notification-relay.fly.toml",
  workers: "deploy/staging/ingest-worker.fly.toml",
} as const satisfies Record<StagingTarget, string>;

/** Where a deploy writes its environment's configs, relative to the checkout (beside deploy/fly, so paths agree). */
export const renderedFile = (target: StagingTarget) =>
  `deploy/rendered/${basename(PRODUCTION_FILES[target])}`;

/** The command that regenerates the staging files; the generated header names it. */
const WRITE_CONFIGS_COMMAND =
  "bun --no-env-file scripts/deploy-staging.ts --write-configs";

/** The warning the worker file carries over from production: the one thing that must stay true of it. */
const WORKERS_WARNING = [
  "# The worker is not a standing app: this app only holds the worker image, and the API's machine manager",
  "# creates the machines, one job each. NEVER run `fly deploy` on this file without `--build-only`.",
];

function stagingHeader(target: StagingTarget): string[] {
  return [
    `# GENERATED from ${PRODUCTION_FILES[target]} by \`${WRITE_CONFIGS_COMMAND}\`. Do not edit it:`,
    "# change the production file and regenerate (tests/deploy checks that they agree).",
    "# Staging (C133) is the same shape in its own apps and databases. Only the app names, the internal URLs,",
    "# the public fly.dev origins and the Sentry environment differ. The runbook is deploy/staging/README.md.",
  ];
}

function renderedHeader(target: StagingTarget, env: r<Environment>): string[] {
  return [
    `# RENDERED from ${PRODUCTION_FILES[target]} for ${env.kind} by scripts/deploy; never committed.`,
  ];
}

/** The text after production's leading comment block, which describes production and is replaced. */
function afterLeadingComments(text: string): string {
  const lines = text.split("\n");
  const first = lines.findIndex(
    (line) => line.trim() !== "" && !line.startsWith("#"),
  );
  return lines.slice(first).join("\n");
}

/** A production file's body with the environment's names, origins, region and Sentry environment. */
function renderBody(production: string, env: r<Environment>): string {
  return (
    afterLeadingComments(production)
      // The public origins first: they may be the owner's own domains rather than the fly.dev names.
      .replace(/^([ \t]*AUTH_BASE_URL = )"[^"]*"$/m, `$1"${env.origins.api}"`)
      .replace(/^([ \t]*PUBLIC_ORIGIN = )"[^"]*"$/m, `$1"${env.origins.relay}"`)
      // Names and internal URLs carry the app name.
      .replace(
        /\btelephone-computer-(api|relay|workers)\b/g,
        (_match, target: StagingTarget) => env.apps[target],
      )
      .replace(
        /^primary_region = "[^"]*"$/m,
        `primary_region = "${env.region}"`,
      )
      .replace(
        /^([ \t]*SENTRY_ENVIRONMENT = )"production"$/m,
        `$1"${env.kind}"`,
      )
  );
}

/** The config text of `target` for an environment, from the production file's text. */
function renderConfig(
  target: StagingTarget,
  production: string,
  env: r<Environment>,
  header: "staging" | "rendered" = "rendered",
): string {
  const lines =
    header === "staging" ? stagingHeader(target) : renderedHeader(target, env);
  const warning = target === "workers" ? ["#", ...WORKERS_WARNING] : [];
  return `${[...lines, ...warning, ""].join("\n")}${renderBody(production, env)}`;
}

/** Writes the three staging files from the production ones under `root`. */
export function writeStagingConfigs(root: string): string[] {
  const targets = Object.keys(PRODUCTION_FILES) as StagingTarget[];
  for (const target of targets)
    writeFileSync(
      join(root, STAGING_FILES[target]),
      renderConfig(
        target,
        readFileSync(join(root, PRODUCTION_FILES[target]), "utf8"),
        STAGING,
        "staging",
      ),
    );
  return targets.map((target) => STAGING_FILES[target]);
}

/** Writes the environment's three configs into a checkout, from the checkout's own production files. */
export function writeRenderedConfigs(
  checkout: string,
  env: r<Environment>,
): string[] {
  const targets = Object.keys(PRODUCTION_FILES) as StagingTarget[];
  mkdirSync(join(checkout, "deploy/rendered"), { recursive: true });
  for (const target of targets)
    writeFileSync(
      join(checkout, renderedFile(target)),
      renderConfig(
        target,
        readFileSync(join(checkout, PRODUCTION_FILES[target]), "utf8"),
        env,
      ),
    );
  return targets.map(renderedFile);
}
