import { join } from "node:path";
import type { EnvironmentKind } from "./backend/names";
import { chooseCloud } from "./account";
import { makeAuto, readKeysFile } from "./auto";
import { chooseApps, chooseFeatures } from "./choices";
import { runCredentialWizard } from "./credentials/wizard";
import { openVault } from "./credentials/vault";
import { writeDerived } from "./derived";
import { flagProblems, replacedKeys, type Flags } from "./flags";
import {
  FlagRefused,
  NeedsAnswer,
  choose,
  heading,
  mark,
  unattended,
  type Io,
} from "./prompt";
import {
  environmentOf,
  loadProfile,
  saveProfile,
  secretsDirOf,
} from "./profile";
import { licensingGate, reviewPlan } from "./review";
import { runner, step, type CliDeps, type Session } from "./session";
import { checkLogins, checkTools } from "./setup";
import { nextSteps, shipApps, shipBackend, shipDomains } from "./ship";
import { retireIfMoved, savedScopes } from "./turso-move";

export type { CliDeps };

// `npm run deploy`: the whole deploy as one conversation. It picks the environment, checks this Mac, asks for the cloud
// names and every credential (explaining how to make each), shows the plan and the licensing gate, then deploys the
// backend and builds the apps. Answers are saved, so a second run only asks what changed. `--dry-run` asks everything
// and saves the answers, but creates nothing in Fly or Turso and builds nothing: it prints what it would run.
// Every question also has a flag, and `--yes` takes the default of the rest, so a run needs no one at the keyboard
// (flags.ts). Exit codes: 0 done, 1 stopped, 2 a flag cannot be used, 3 it needs an answer, a key or the owner.

function pickKind(d: r<CliDeps>): Promise<EnvironmentKind> | EnvironmentKind {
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
      "env",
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

/** Step 5: every credential. False when a run nobody can ask is missing keys or was handed a wrong one. */
async function credentials(s: re<Session>): Promise<boolean> {
  const outcome = await runCredentialWizard({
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
  if (outcome.missing.length === 0 && outcome.refused.length === 0) return true;
  if (outcome.missing.length > 0)
    s.d.io.print(mark.bad(`keys still missing: ${outcome.missing.join(", ")}`));
  if (outcome.refused.length > 0)
    s.d.io.print(mark.bad(`keys refused: ${outcome.refused.join(", ")}`));
  s.d.io.print(
    mark.info(
      "nothing was prompted for: give each key in an environment variable with its own name, or in a dotenv file with --keys-from <file> (--replace-keys <KEY> replaces a saved one), or run `npm run deploy` in a terminal to be asked",
    ),
  );
  return false;
}

/** Steps 1 to 5: everything the owner decides or supplies. Returns the exit code that stops the run, or undefined. */
async function prepare(s: re<Session>): Promise<number | undefined> {
  step(s, 1);
  await chooseApps(s.d.io, s.profile);
  await chooseFeatures(s.d.io, s.profile);
  saveProfile(s.secretsDir, s.profile);
  step(s, 2);
  if (!(await checkTools(s))) return 1;
  saveProfile(s.secretsDir, s.profile);
  step(s, 3);
  await checkLogins(s);
  step(s, 4);
  await chooseCloud(
    { io: s.d.io, reader: runner(s, false, true), repo: s.d.repo },
    s.profile,
  );
  retireMovedTurso(s);
  saveProfile(s.secretsDir, s.profile);
  step(s, 5);
  const settled = await credentials(s);
  if (settled) writeDerived(s.profile, s.vault);
  saveProfile(s.secretsDir, s.profile);
  return settled ? undefined : 3;
}

/** Steps 6 to 8: the licensing gate and the plan, the backend, and the apps. Returns the exit code. */
async function ship(s: re<Session>): Promise<number> {
  step(s, 6);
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
  step(s, 7);
  if (!(await shipBackend(shipDeps, s.profile))) return 1;
  await shipDomains(shipDeps, s.profile);
  step(s, 8);
  const made = await shipApps(shipDeps, s.profile);
  saveProfile(s.secretsDir, s.profile);
  nextSteps(s.d.io, s.profile, made);
  return 0;
}

/** What stops a run: a flag that cannot be used, a question nobody can answer, or a failure. The exit code. */
function stopped(
  io: r<Io>,
  error: unknown,
  secrets: readonly string[],
): number {
  if (error instanceof FlagRefused) {
    io.print(mark.bad(`cannot use ${error.message}`));
    return 2;
  }
  if (error instanceof NeedsAnswer) {
    io.print(mark.bad(`stopped: ${error.message}`));
    io.print(mark.info("your answers so far are kept"));
    return 3;
  }
  if (!(error instanceof Error)) throw error;
  // No saved value may reach the log.
  const shown = secrets.reduce(
    (text, value) => text.split(value).join("***"),
    error.message,
  );
  io.print(mark.bad(`stopped: ${shown}`));
  io.print(
    mark.info("fix that and run `npm run deploy` again; your answers are kept"),
  );
  return 1;
}

/** The conversation after the environment is known. */
async function converse(d: r<CliDeps>, kind: EnvironmentKind): Promise<number> {
  const secretsDir = secretsDirOf(d.repo, kind);
  const profile = loadProfile(secretsDir, kind);
  const s: Session = {
    d,
    profile,
    secretsDir,
    vault: openVault(secretsDir),
    tursoWas: savedScopes(secretsDir, profile),
  };
  d.io.print(mark.info(`saved answers and keys: ${join(".secrets", kind)}/`));
  try {
    return (await prepare(s)) ?? (await ship(s));
  } catch (error) {
    return stopped(d.io, error, s.vault.values());
  }
}

/** The flags that cannot be used, before anything is asked, and the `--keys-from` file read. */
function checked(d: r<CliDeps>, flags: Flags) {
  const problems = flagProblems(flags);
  const keys = readKeysFile(d.repo, flags);
  if (typeof keys === "string") problems.push(keys);
  else
    for (const key of replacedKeys(flags))
      if ((keys.keys[key] ?? d.env[key] ?? "") === "")
        problems.push(
          `--replace-keys ${key}: nothing supplies a new value (set ${key} in the environment or in the --keys-from file)`,
        );
  return { problems, keys };
}

export async function runCli(deps: r<CliDeps>): Promise<number> {
  const flags = deps.args.flags ?? {};
  const { problems, keys } = checked(deps, flags);
  if (problems.length > 0 || typeof keys === "string") {
    for (const problem of problems)
      deps.io.print(mark.bad(`cannot use ${problem}`));
    return 2;
  }
  const d: CliDeps = {
    ...deps,
    io: {
      print: (line) => deps.io.print(line),
      ask: (question, hidden) => deps.io.ask(question, hidden),
      close: () => deps.io.close(),
      auto: makeAuto(flags, {
        interactive: deps.interactive ?? true,
        env: deps.env,
        keys: keys.keys,
        keysFile: keys.file,
      }),
    },
  };
  heading(
    d.io,
    `telephone.computer deploy${d.args.dryRun ? " — dry run" : ""}`,
  );
  d.io.print(
    mark.info(
      unattended(d.io)
        ? "Running without questions: a flag answers its question, --yes takes the default of the rest, and a question nobody can answer stops the run. Answers are saved in .secrets/, never in Git."
        : "Every question has a default in [brackets] or marked (default); press Enter to take it. Answers are saved in .secrets/, never in Git.",
    ),
  );
  try {
    return await converse(d, await pickKind(d));
  } catch (error) {
    return stopped(d.io, error, []);
  }
}
