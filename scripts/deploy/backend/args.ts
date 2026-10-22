import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { STAGING, STAGING_TARGETS, type StagingTarget } from "./names";
import { STAGING_SECRETS_DIR } from "./secrets";
import type { Settings } from "./steps";

export const USAGE = `Usage: bun --no-env-file scripts/deploy-staging.ts --org <fly-org> [--only relay|workers|api] [--commit <rev>] [--dry-run]
         [--turso-org <slug>] [--secrets-dir <dir>] [--owner-secrets-dir <dir>] [--env-file <file>]
       bun --no-env-file scripts/deploy-staging.ts --write-configs
Deploys the staging environment (C133): the apps and databases named telephone-computer-staging-*, nothing else.
  --org           the Fly organization the apps are created in (fly orgs list)
  --only          one app; the default is relay, then workers, then api
  --commit        the revision to deploy (default HEAD); it is built from a checkout of exactly that commit
  --dry-run       print every command and action, run none
  --turso-org     the Turso organization slug, for the API's secrets (turso org list)
  --write-configs regenerate deploy/staging/*.fly.toml from deploy/fly/*.fly.toml, then exit`;

export type DeployArgs = {
  dryRun: boolean;
  only: StagingTarget | undefined;
  settings: Settings;
};
export type ParsedArgs =
  | { kind: "usage"; message: string }
  | { kind: "write-configs" }
  | { kind: "deploy"; args: DeployArgs };

const isTarget = (value: string): value is StagingTarget =>
  (STAGING_TARGETS as readonly string[]).includes(value);

const OPTIONS = {
  org: { type: "string" },
  only: { type: "string" },
  commit: { type: "string", default: "HEAD" },
  "dry-run": { type: "boolean", default: false },
  "turso-org": { type: "string" },
  "secrets-dir": { type: "string" },
  "owner-secrets-dir": { type: "string" },
  "env-file": { type: "string" },
  "write-configs": { type: "boolean", default: false },
} as const;

/** The command line's options, or the reason `parseArgs` refused it (an unknown flag, a missing value). */
function readOptions(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], options: OPTIONS, strict: true })
      .values;
  } catch (error) {
    if (error instanceof TypeError) return error.message;
    throw error;
  }
}

/** The command line, resolved against the repository root, or the reason it is wrong. */
export function parseDeployArgs(
  argv: readonly string[],
  repo: string,
): ParsedArgs {
  const values = readOptions(argv);
  if (typeof values === "string") return { kind: "usage", message: values };
  if (values["write-configs"]) return { kind: "write-configs" };
  const only = values.only;
  if (only !== undefined && !isTarget(only))
    return {
      kind: "usage",
      message: `--only is one of ${STAGING_TARGETS.join(", ")}`,
    };
  if (values.org === undefined || values.org === "")
    return { kind: "usage", message: "--org is required" };
  return {
    kind: "deploy",
    args: {
      dryRun: values["dry-run"],
      only,
      settings: {
        env: STAGING,
        repo,
        secretsDir: resolve(repo, values["secrets-dir"] ?? STAGING_SECRETS_DIR),
        ownerSecretsDir: resolve(
          repo,
          values["owner-secrets-dir"] ?? ".secrets",
        ),
        envFile: resolve(repo, values["env-file"] ?? ".env"),
        org: values.org,
        rev: values.commit,
        tursoOrg: values["turso-org"],
      },
    },
  };
}
