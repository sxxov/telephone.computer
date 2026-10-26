import { createRunner, type Runner, type Spawn } from "./backend/exec";
import type { EnvironmentKind } from "./backend/names";
import type { Deps } from "./backend/steps";
import type { TursoScope } from "./backend/turso-scope";
import type { Vault } from "./credentials/vault";
import type { Flags } from "./flags";
import { STEP_TITLES } from "./flags";
import { heading, type Io } from "./prompt";
import { environmentOf, type Profile } from "./profile";
import type { Part } from "./tools";

// What one run of `npm run deploy` shares between its steps: its inputs, the profile being decided, and the vault of
// saved keys.

type CliArgs = {
  dryRun: boolean;
  kind: EnvironmentKind | undefined;
  /** The answers given on the command line; none asks every question. */
  flags?: Flags;
};

export type CliDeps = {
  args: r<CliArgs>;
  io: r<Io>;
  spawn: Spawn;
  http: Deps["http"];
  repo: string;
  home: string;
  env: r<Record<string, string | undefined>>;
  now: () => Date;
  freeBytes: () => number;
  /** Whether a person can type an answer (standard input is a terminal). A test that scripts one leaves it out. */
  interactive?: boolean;
};

export type Session = {
  d: r<CliDeps>;
  profile: Profile;
  secretsDir: string;
  vault: Vault;
  /** The Turso organization and group the saved secrets were made for, read before the cloud questions change them. */
  tursoWas: readonly TursoScope[];
};

const STEPS = STEP_TITLES.length;

/** The heading of step `index` (1 to 8). */
export const step = (s: r<Session>, index: number) =>
  heading(
    s.d.io,
    `Step ${index} of ${STEPS} — ${STEP_TITLES[index - 1] ?? ""}`,
  );

/**
 * A runner over the session's current names; `dry` prints commands instead of running them. A silent one runs checks
 * whose results are printed instead of their command lines.
 */
export function runner(s: r<Session>, dry: boolean, silent = false): Runner {
  return createRunner({
    dryRun: dry,
    env: environmentOf(s.profile),
    repo: s.d.repo,
    spawn: s.d.spawn,
    print: silent ? () => undefined : (line) => s.d.io.print(line),
    secrets: () => s.vault.values(),
  });
}

export const partsOf = (profile: r<Profile>): Part[] => [
  "backend",
  ...(profile.android === "skip" ? [] : (["android"] as const)),
  ...(profile.ios === "skip" ? [] : (["ios"] as const)),
];
