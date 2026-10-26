import { join } from "node:path";
import { createRunner, type Runner, type Spawn } from "./backend/exec";
import type { EnvironmentKind } from "./backend/names";
import type { Deps } from "./backend/steps";
import { chooseCloud } from "./account";
import { chooseApps, chooseFeatures } from "./choices";
import { runCredentialWizard } from "./credentials/wizard";
import { openVault, type Vault } from "./credentials/vault";
import { writeDerived } from "./derived";
import {
  InputEnded,
  choose,
  heading,
  instructions,
  mark,
  pause,
  type Io,
} from "./prompt";
import {
  environmentOf,
  loadProfile,
  saveProfile,
  secretsDirOf,
  type Profile,
} from "./profile";
import { licensingGate, reviewPlan } from "./review";
import { nextSteps, shipApps, shipBackend, shipDomains } from "./ship";
import { reportTools, whoami, type Part } from "./tools";
import type { TursoScope } from "./backend/turso-scope";
import { retireIfMoved, savedScopes } from "./turso-move";

// `npm run deploy`: the whole deploy as one conversation. It picks the environment, checks this Mac, asks for the cloud
// names and every credential (explaining how to make each), shows the plan and the licensing gate, then deploys the
// backend and builds the apps. Answers are saved, so a second run only asks what changed. `--dry-run` asks everything
// and saves the answers, but creates nothing in Fly or Turso and builds nothing: it prints what it would run.

type CliArgs = { dryRun: boolean; kind: EnvironmentKind | undefined };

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
};

type Session = {
  d: r<CliDeps>;
  profile: Profile;
  secretsDir: string;
  vault: Vault;
  /** The Turso organization and group the saved secrets were made for, read before the cloud questions change them. */
  tursoWas: readonly TursoScope[];
};

const STEPS = 8;
const step = (s: r<Session>, index: number, title: string) =>
  heading(s.d.io, `Step ${index} of ${STEPS} — ${title}`);

/**
 * A runner over the session's current names; `dry` prints commands instead of running them. A silent one runs checks
 * whose results are printed instead of their command lines.
 */
function runner(s: r<Session>, dry: boolean, silent = false): Runner {
  return createRunner({
    dryRun: dry,
    env: environmentOf(s.profile),
    repo: s.d.repo,
    spawn: s.d.spawn,
    print: silent ? () => undefined : (line) => s.d.io.print(line),
    secrets: () => s.vault.values(),
  });
}

const partsOf = (profile: r<Profile>): Part[] => [
  "backend",
  ...(profile.android === "skip" ? [] : (["android"] as const)),
  ...(profile.ios === "skip" ? [] : (["ios"] as const)),
];

/** Tools, until everything is installed, the owner drops the app builds, or stops. False stops the run. */
async function checkTools(s: re<Session>): Promise<boolean> {
  const toolDeps = {
    io: s.d.io,
    x: runner(s, false, true),
    home: s.d.home,
    env: s.d.env,
    freeBytes: s.d.freeBytes,
  };
  while (!(await reportTools(toolDeps, partsOf(s.profile)))) {
    const next = await choose(
      s.d.io,
      "Some tools are missing.",
      [
        { value: "again", label: "I installed them — check again" },
        { value: "backend", label: "Skip the app builds this time" },
        { value: "stop", label: "Stop here" },
      ],
      "again",
    );
    if (next === "stop") return false;
    if (next === "backend") {
      s.profile.android = "skip";
      s.profile.ios = "skip";
    }
  }
  return true;
}

/** The owner's Fly and Turso logins: this program never logs in for them. */
async function checkLogins(s: r<Session>) {
  const reader = runner(s, false, true);
  for (const tool of ["fly", "turso"] as const) {
    let account = await whoami(reader, tool);
    while (account === undefined) {
      instructions(s.d.io, `Log in to ${tool === "fly" ? "Fly.io" : "Turso"}`, [
        `Open another Terminal tab and run: ${tool} auth login`,
        "Finish the sign-in in the browser it opens, then come back here.",
      ]);
      await pause(s.d.io, "When you are logged in");
      account = await whoami(reader, tool);
    }
    s.d.io.print(mark.ok(`${tool}: logged in as ${account}`));
  }
}

async function pickKind(d: r<CliDeps>): Promise<EnvironmentKind> {
  return (
    d.args.kind ??
    choose(
      d.io,
      "Which environment?",
      [
        {
          value: "staging",
          label: "Staging — the test copy (fly.dev names, pilot grants)",
        },
        { value: "production", label: "Production — real users; spends money" },
      ],
      "staging",
    )
  );
}

/** A move to another Turso organization or group keeps nothing that was made for the old one. */
function retireMovedTurso(s: r<Session>) {
  const removed = retireIfMoved(s.secretsDir, s.tursoWas, s.profile);
  if (removed.length > 0)
    s.d.io.print(
      mark.warn(
        `the Turso organization or group changed, so ${removed.join(", ")} (made for the old one) were removed: you will be asked for the new group token, and the databases are made in the new group`,
      ),
    );
}

/** Steps 1 to 5: everything the owner decides or supplies. False stops the run. */
async function prepare(s: re<Session>): Promise<boolean> {
  step(s, 1, "What to build");
  await chooseApps(s.d.io, s.profile);
  await chooseFeatures(s.d.io, s.profile);
  saveProfile(s.secretsDir, s.profile);
  step(s, 2, "Tools on this Mac");
  if (!(await checkTools(s))) return false;
  saveProfile(s.secretsDir, s.profile);
  step(s, 3, "Your Fly.io and Turso logins");
  await checkLogins(s);
  step(s, 4, "Cloud names");
  await chooseCloud(
    { io: s.d.io, reader: runner(s, false, true), repo: s.d.repo },
    s.profile,
  );
  retireMovedTurso(s);
  saveProfile(s.secretsDir, s.profile);
  step(s, 5, "Keys and credentials");
  await runCredentialWizard({
    io: s.d.io,
    vault: s.vault,
    context: {
      profile: s.profile,
      repo: s.d.repo,
      http: s.d.http,
      saved: (key) => s.vault.get(key, ["api", "relay", "app", "signing"]),
    },
    profile: s.profile,
    home: s.d.home,
    now: s.d.now,
  });
  writeDerived(s.profile, s.vault);
  saveProfile(s.secretsDir, s.profile);
  return true;
}

/** Steps 6 to 8: the licensing gate and the plan, the backend, and the apps. Returns the exit code. */
async function ship(s: re<Session>): Promise<number> {
  step(s, 6, "Check the plan");
  await licensingGate(s.d.io, s.profile);
  saveProfile(s.secretsDir, s.profile);
  if (
    !(await reviewPlan(
      s.d.io,
      s.profile,
      environmentOf(s.profile),
      s.d.args.dryRun,
    ))
  )
    return 1;
  const shipDeps = {
    io: s.d.io,
    x: runner(s, s.d.args.dryRun),
    reader: runner(s, false),
    spawn: s.d.spawn,
    repo: s.d.repo,
    home: s.d.home,
    secretsDir: s.secretsDir,
    env: s.d.env,
    http: s.d.http,
    now: s.d.now,
  };
  step(s, 7, "Deploy the backend");
  if (!(await shipBackend(shipDeps, s.profile))) return 1;
  await shipDomains(shipDeps, s.profile);
  step(s, 8, "Build the apps");
  const made = await shipApps(shipDeps, s.profile);
  saveProfile(s.secretsDir, s.profile);
  nextSteps(s.d.io, s.profile, made);
  return 0;
}

export async function runCli(d: r<CliDeps>): Promise<number> {
  heading(
    d.io,
    `telephone.computer deploy${d.args.dryRun ? " — dry run" : ""}`,
  );
  d.io.print(
    mark.info(
      "Every question has a default in [brackets] or marked (default); press Enter to take it. Answers are saved in .secrets/, never in Git.",
    ),
  );
  const kind = await pickKind(d).catch((error: unknown) => {
    if (error instanceof InputEnded) return undefined;
    throw error;
  });
  if (kind === undefined) return 1;
  const secretsDir = secretsDirOf(d.repo, kind);
  const profile = loadProfile(secretsDir, kind);
  const s: Session = {
    d,
    profile,
    secretsDir,
    vault: openVault(secretsDir),
    tursoWas: savedScopes(secretsDir, profile),
  };
  s.d.io.print(mark.info(`saved answers and keys: ${join(".secrets", kind)}/`));
  try {
    return (await prepare(s)) ? await ship(s) : 1;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const shown = s.vault
      .values()
      .reduce((text, value) => text.split(value).join("***"), error.message);
    d.io.print(mark.bad(`stopped: ${shown}`));
    d.io.print(
      mark.info(
        "fix that and run `npm run deploy` again; your answers are kept",
      ),
    );
    return 1;
  }
}
