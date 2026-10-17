// The staging environment's names (C133) and the guard that keeps every command on them. The owner's
// Fly and Turso accounts hold other projects, so no command may name an app or a database that does
// not start with `telephone-computer-staging-`.

const STAGING_NAME = /^telephone-computer-staging-[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Fly app names and Turso database names both fit in 63 characters. */
const MAX_NAME_LENGTH = 63;

export type StagingTarget = "api" | "relay" | "workers";
export const STAGING_TARGETS = [
  "relay",
  "workers",
  "api",
] as const satisfies readonly StagingTarget[];

export const STAGING_APPS = {
  api: "telephone-computer-staging-api",
  relay: "telephone-computer-staging-relay",
  workers: "telephone-computer-staging-workers",
} as const satisfies Record<StagingTarget, string>;

export const STAGING_DATABASES = {
  control: "telephone-computer-staging-control",
  relay: "telephone-computer-staging-relay",
} as const;

/** The existing Turso group in Tokyo that holds every database of the project (deploy/turso.md). Never created here. */
export const TURSO_GROUP = "telephone-computer";
export const STAGING_REGION = "sin";

/** The public origin of a staging app on Fly's default hostname. */
export function stagingOrigin(app: string): string {
  return `https://${stagingName(app)}.fly.dev`;
}

/** The name, or an error when it is not a staging name: the guard every command target passes. */
export function stagingName(name: string): string {
  if (name.length > MAX_NAME_LENGTH || !STAGING_NAME.test(name))
    throw new Error(
      `refusing "${name}": every app and database this script touches must be named telephone-computer-staging-<name>`,
    );
  return name;
}
