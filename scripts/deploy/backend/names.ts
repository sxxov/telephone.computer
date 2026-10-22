// The names an environment deploys under, and the guard that keeps every command on them. The owner's Fly and
// Turso accounts hold other projects, so no command may name an app or a database outside the environment.

/** Lowercase letters, digits and single dashes: what both Fly app names and Turso database names accept. */
const CLOUD_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
/** Fly app names and Turso database names both fit in 63 characters. */
const MAX_NAME_LENGTH = 63;

export type StagingTarget = "api" | "relay" | "workers";
export const STAGING_TARGETS = [
  "relay",
  "workers",
  "api",
] as const satisfies readonly StagingTarget[];

export type EnvironmentKind = "staging" | "production";

/** Everything that differs between two deployments of the same three apps. */
export type Environment = {
  kind: EnvironmentKind;
  apps: Record<StagingTarget, string>;
  databases: { control: string; relay: string };
  /** The existing Turso group the databases (and the API's tenant databases) live in. */
  tursoGroup: string;
  /** The Fly region every standing machine runs in. */
  region: string;
  /** The public HTTPS origins the API and the relay serve at: their fly.dev names, or the owner's own domains. */
  origins: { api: string; relay: string };
};

/** The existing Turso group in Tokyo that holds every database of the project (deploy/turso.md). Never created here. */
const TURSO_GROUP = "telephone-computer";
const STAGING_REGION = "sin";

/** The public origin of an app on Fly's default hostname. */
export const flyOrigin = (app: string) => `https://${app}.fly.dev`;

const STAGING_APPS = {
  api: "telephone-computer-staging-api",
  relay: "telephone-computer-staging-relay",
  workers: "telephone-computer-staging-workers",
} as const satisfies Record<StagingTarget, string>;

const STAGING_DATABASES = {
  control: "telephone-computer-staging-control",
  relay: "telephone-computer-staging-relay",
} as const;

/** The stable staging environment (C133). */
export const STAGING: r<Environment> = {
  kind: "staging",
  apps: STAGING_APPS,
  databases: STAGING_DATABASES,
  tursoGroup: TURSO_GROUP,
  region: STAGING_REGION,
  origins: {
    api: flyOrigin(STAGING_APPS.api),
    relay: flyOrigin(STAGING_APPS.relay),
  },
};

/** Production as deploy/fly/*.fly.toml names it; the interactive deploy lets the owner choose other names. */
export const PRODUCTION: r<Environment> = {
  kind: "production",
  apps: {
    api: "telephone-computer-api",
    relay: "telephone-computer-relay",
    workers: "telephone-computer-workers",
  },
  databases: {
    control: "telephone-computer-control",
    relay: "telephone-computer-relay",
  },
  tursoGroup: TURSO_GROUP,
  region: STAGING_REGION,
  origins: {
    api: flyOrigin("telephone-computer-api"),
    relay: flyOrigin("telephone-computer-relay"),
  },
};

/** Why a name cannot be a Fly app or Turso database name, or undefined when it can. */
export function cloudNameProblem(name: string): string | undefined {
  if (name.length > MAX_NAME_LENGTH)
    return `at most ${MAX_NAME_LENGTH} characters`;
  if (!CLOUD_NAME.test(name))
    return "lowercase letters, digits and single dashes, starting with a letter";
  return undefined;
}

/** Every app and database name the environment may touch. */
function environmentNames(env: r<Environment>): ReadonlySet<string> {
  return new Set([...Object.values(env.apps), ...Object.values(env.databases)]);
}

/** The name, or an error when the environment does not own it: the guard every command target passes. */
export function guardName(env: r<Environment>, name: string): string {
  if (!environmentNames(env).has(name) || cloudNameProblem(name) !== undefined)
    throw new Error(
      `refusing "${name}": this ${env.kind} deploy touches only ${[...environmentNames(env)].join(", ")}`,
    );
  return name;
}
