import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  DATABASE_CREDENTIALS,
  GROUP_TOKEN,
  movedScope,
  recordedScope,
  retireSecrets,
  type TursoScope,
} from "./backend/turso-scope";
import { PROFILE_FILE, type Profile } from "./profile";

// Moving an environment to another Turso organization or group: the token and the database credentials saved for the
// old one must not survive into the new one. The cloud questions can change the organization and group, and the values
// derived from the answers overwrite what api.env records, so the old scope is read before the questions.

/** The Turso scopes the saved answers were made for: the saved profile's, and the one api.env records. */
export function savedScopes(
  secretsDir: string,
  profile: r<Profile>,
): TursoScope[] {
  const saved = existsSync(join(secretsDir, PROFILE_FILE));
  return [
    ...(saved ? [{ org: profile.tursoOrg, group: profile.tursoGroup }] : []),
    recordedScope(secretsDir),
  ];
}

/**
 * Removes the group token and the database credentials when the profile now names another organization or group than
 * `was`, so the credential wizard asks for a new token and the deploy makes the databases in the new group. Returns the
 * key names removed (never their values).
 */
export function retireIfMoved(
  secretsDir: string,
  was: readonly r<TursoScope>[],
  profile: r<Profile>,
): string[] {
  const now = { org: profile.tursoOrg, group: profile.tursoGroup };
  return was.some((scope) => movedScope(scope, now))
    ? retireSecrets(secretsDir, [GROUP_TOKEN, ...DATABASE_CREDENTIALS])
    : [];
}
