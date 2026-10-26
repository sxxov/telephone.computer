import {
  readSecretFile,
  removeSecretEntries,
  secretPath,
  type SecretFile,
} from "./secrets";

// The Turso values that only work in the organization and group they were made in. When the owner moves an environment
// to another organization or group, none of them may be kept: they would point the apps at the old group's databases.

export type TursoScope = { org: string; group: string };

type Scoped = { file: SecretFile; key: string };

/** The token that creates tenant databases in the group: made in the Turso dashboard, so only the owner can renew it. */
export const GROUP_TOKEN: Scoped = {
  file: "api",
  key: "TURSO_GROUP_API_TOKEN",
};

/** The control and relay databases' URLs and tokens, which the deploy makes itself. */
export const DATABASE_CREDENTIALS: readonly Scoped[] = [
  { file: "api", key: "CONTROL_DB_URL" },
  { file: "api", key: "CONTROL_DB_AUTH_TOKEN" },
  { file: "relay", key: "REGISTRATION_DB_URL" },
  { file: "relay", key: "REGISTRATION_DB_AUTH_TOKEN" },
];

/** The organization and group api.env records its Turso values for; empty where it records none. */
export function recordedScope(secretsDir: string): TursoScope {
  const held = readSecretFile(secretPath(secretsDir, "api"));
  return {
    org: held.TURSO_ORGANIZATION ?? "",
    group: held.TURSO_GROUP ?? "",
  };
}

/** True when `was` names another organization or group than `now`. A part it leaves empty says nothing. */
export function movedScope(was: r<TursoScope>, now: r<TursoScope>): boolean {
  return (
    (was.org !== "" && was.org !== now.org) ||
    (was.group !== "" && was.group !== now.group)
  );
}

/** Removes the values from their secret files, keeping every other line. Returns the key names removed. */
export function retireSecrets(
  secretsDir: string,
  values: readonly Scoped[],
): string[] {
  return values.flatMap(({ file, key }) =>
    removeSecretEntries(secretPath(secretsDir, file), [key]),
  );
}
