import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StagingTarget } from "./names";

// The staging Fly configs are generated from the production ones in deploy/fly/ by a fixed set of text
// substitutions, so the two cannot drift: tests/deploy regenerates them and compares. Generated files are
// committed so `fly config validate` and a reviewer can read exactly what is deployed.

const PRODUCTION_FILES = {
  api: "deploy/fly/api.fly.toml",
  relay: "deploy/fly/notification-relay.fly.toml",
  workers: "deploy/fly/ingest-worker.fly.toml",
} as const satisfies Record<StagingTarget, string>;

export const STAGING_FILES = {
  api: "deploy/staging/api.fly.toml",
  relay: "deploy/staging/notification-relay.fly.toml",
  workers: "deploy/staging/ingest-worker.fly.toml",
} as const satisfies Record<StagingTarget, string>;

/** The command that regenerates the staging files; the generated header names it. */
const WRITE_CONFIGS_COMMAND =
  "bun --no-env-file scripts/deploy-staging.ts --write-configs";

/** The warning the worker file carries over from production: the one thing that must stay true of it. */
const WORKERS_WARNING = [
  "# The worker is not a standing app: this app only holds the worker image, and the API's machine manager",
  "# creates the machines, one job each. NEVER run `fly deploy` on this file without `--build-only`.",
];

function header(target: StagingTarget): string {
  return [
    `# GENERATED from ${PRODUCTION_FILES[target]} by \`${WRITE_CONFIGS_COMMAND}\`. Do not edit it:`,
    "# change the production file and regenerate (tests/deploy checks that they agree).",
    "# Staging (C133) is the same shape in its own apps and databases. Only the app names, the internal URLs,",
    "# the public fly.dev origins and the Sentry environment differ. The runbook is deploy/staging/README.md.",
    ...(target === "workers" ? ["#", ...WORKERS_WARNING] : []),
    "",
  ].join("\n");
}

/** The text after production's leading comment block, which describes production and is replaced. */
function afterLeadingComments(text: string): string {
  const lines = text.split("\n");
  const first = lines.findIndex(
    (line) => line.trim() !== "" && !line.startsWith("#"),
  );
  return lines.slice(first).join("\n");
}

/** The staging file for a production file's text. */
function stagingConfigText(target: StagingTarget, production: string): string {
  const body = afterLeadingComments(production)
    // Names, internal URLs and public origins all carry the app name.
    .replace(
      /\btelephone-computer-(api|relay|workers)\b/g,
      "telephone-computer-staging-$1",
    )
    .replace(/^([ \t]*SENTRY_ENVIRONMENT = )"production"$/m, '$1"staging"');
  return `${header(target)}${body}`;
}

/** Writes the three staging files from the production ones under `root`. */
export function writeStagingConfigs(root: string): string[] {
  const targets = Object.keys(PRODUCTION_FILES) as StagingTarget[];
  for (const target of targets)
    writeFileSync(
      join(root, STAGING_FILES[target]),
      stagingConfigText(
        target,
        readFileSync(join(root, PRODUCTION_FILES[target]), "utf8"),
      ),
    );
  return targets.map((target) => STAGING_FILES[target]);
}
