import { type } from "arktype";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CommandFailed, type Runner } from "./backend/exec";
import { REGION, type StagingTarget } from "./backend/names";
import {
  announce,
  choose,
  confirm,
  instructions,
  mark,
  NeedsAnswer,
  pause,
  text,
  unattended,
  type Io,
} from "./prompt";
import { PROFILE_FILE, loadProfile, type Profile } from "./profile";
import { cloudNameProblem, hostProblem, regionProblem } from "./rules";

// The cloud names: the Fly organization and region, the Turso organization and group, and the names of the three
// apps and two databases. Each starts from the saved answer (or the defaults deploy/fly uses), is checked for form, and
// is checked against the account: an app that already exists must be this environment's, and no name may be the other
// environment's.

export type AccountDeps = { io: r<Io>; reader: Runner; repo: string };

/** Reads an account listing; undefined when the CLI could not (not logged in, an old CLI). */
async function listing(d: r<AccountDeps>, argv: readonly string[]) {
  try {
    return await d.reader.run({ effect: "read", argv });
  } catch (error) {
    if (error instanceof CommandFailed) return undefined;
    throw error;
  }
}

const FlyOrgs = type({ "[string]": "string" });
const AppRows = type({ "Name?": "string", "name?": "string" }).array();

/** The organization slugs of `fly orgs list --json` (an object of slug to name). */
function flyOrgSlugs(output: string): string[] {
  const orgs = FlyOrgs(JSON.parse(output) as unknown);
  return orgs instanceof type.errors ? [] : Object.keys(orgs);
}

/**
 * One column of a table a CLI prints, found by its header (the Turso CLI prints `NAME  SLUG …`), without the header:
 * the slugs of Turso organizations, the names of groups.
 */
function tableColumn(output: string, header: string): string[] {
  const [head = "", ...rows] = output.split("\n");
  const index = Math.max(0, head.trim().split(/\s+/).indexOf(header));
  return rows
    .map((line) => line.trim().split(/\s+/)[index] ?? "")
    .filter((name) => /^[a-z0-9][a-z0-9-]*$/.test(name));
}

/** Picks one of the account's names, or types one when the listing is empty or unreadable. */
async function pick(
  io: r<Io>,
  question: string,
  names: readonly string[],
  saved: string,
  flag: string,
) {
  if (names.length === 0)
    return text(io, question, {
      ...(saved === "" ? {} : { fallback: saved }),
      flag,
    });
  return choose(
    io,
    question,
    names.map((name) => ({ value: name, label: name })),
    names.includes(saved) ? saved : (names[0] ?? ""),
    flag,
  );
}

/** The Turso group: an existing one, or a new one made with the owner's go-ahead. */
async function chooseGroup(d: r<AccountDeps>, profile: wr<Profile>) {
  const groups = tableColumn(
    (await listing(d, ["turso", "group", "list"])) ?? "",
    "NAME",
  );
  // `--turso-group` names the group: one the account lists is used, any other is a new group to make.
  const named = d.io.auto?.flag("turso-group");
  const existing =
    groups.length > 0 &&
    (named === undefined
      ? !(await confirm(
          d.io,
          "Make a new Turso group instead of using an existing one?",
          false,
        ))
      : groups.includes(String(named)));
  if (existing) {
    profile.tursoGroup = await pick(
      d.io,
      "Turso group for the databases",
      groups,
      profile.tursoGroup,
      "turso-group",
    );
    return;
  }
  profile.tursoGroup = await text(d.io, "Name of the new Turso group", {
    fallback: profile.tursoGroup,
    problem: cloudNameProblem,
    flag: "turso-group",
  });
  instructions(d.io, "Create the group", [
    "Pick the location of the Fly region: aws-ap-northeast-1 is Tokyo, beside Fly's nrt; `turso db locations` lists them.",
    `Run in another Terminal tab: turso group create ${profile.tursoGroup} --location aws-ap-northeast-1`,
    "A new group is free on Turso's free plan if it allows another group; check your plan's limit first.",
  ]);
  await pause(d.io, "When the group exists");
}

/** The Fly and Turso organizations, the region and the group. */
async function chooseOrganizations(d: r<AccountDeps>, profile: wr<Profile>) {
  const flyOrgs = flyOrgSlugs(
    (await listing(d, ["fly", "orgs", "list", "--json"])) ?? "{}",
  );
  profile.flyOrg = await pick(
    d.io,
    "Fly organization the apps live in",
    flyOrgs,
    profile.flyOrg,
    "fly-org",
  );
  if (profile.region !== REGION)
    d.io.print(
      mark.warn(
        `${REGION} (Tokyo, beside Turso) is the region of both environments; your saved answer is ${profile.region}. Type ${REGION} to move the apps there.`,
      ),
    );
  profile.region = await text(
    d.io,
    `Fly region (${REGION} is Tokyo, beside Turso; \`fly platform regions\` lists them)`,
    {
      fallback: profile.region,
      problem: regionProblem,
      flag: "region",
    },
  );
  const tursoOrgs = tableColumn(
    (await listing(d, ["turso", "org", "list"])) ?? "",
    "SLUG",
  );
  profile.tursoOrg = await pick(
    d.io,
    "Turso organization (the turso CLI acts on the one it is switched to)",
    tursoOrgs,
    profile.tursoOrg,
    "turso-org",
  );
  d.io.print(
    mark.info(
      `if the turso CLI is on another organization, run: turso org switch ${profile.tursoOrg}`,
    ),
  );
  await chooseGroup(d, profile);
}

/** The other environment's names, which this one may not reuse. */
function otherNames(repo: string, profile: r<Profile>): Set<string> {
  const other = profile.kind === "staging" ? "production" : "staging";
  const dir = join(repo, ".secrets", other);
  const saved = existsSync(join(dir, PROFILE_FILE))
    ? loadProfile(dir, other)
    : undefined;
  return new Set(
    saved === undefined
      ? []
      : [...Object.values(saved.apps), ...Object.values(saved.databases)],
  );
}

const APP_FLAGS: Record<StagingTarget, string> = {
  api: "api-app",
  relay: "relay-app",
  workers: "workers-app",
};

const APP_LABELS: Record<StagingTarget, string> = {
  api: "the API",
  relay: "the notification relay",
  workers: "the worker image",
};

/** One app's name: a valid one the other environment does not use, and, if it exists in the account, this environment's. */
async function chooseApp(
  d: r<AccountDeps>,
  profile: wr<Profile>,
  target: StagingTarget,
  names: r<{
    apps: ReadonlySet<string>;
    problem: (value: string) => string | undefined;
  }>,
) {
  const flag = APP_FLAGS[target];
  profile.apps[target] = await text(
    d.io,
    `Fly app name for ${APP_LABELS[target]}`,
    { fallback: profile.apps[target], problem: names.problem, flag },
  );
  const name = profile.apps[target];
  if (!names.apps.has(name)) return;
  if (
    await confirm(
      d.io,
      `${name} already exists in your Fly account. Is it this ${profile.kind} ${target}?`,
      false,
      "existing-apps",
    )
  )
    return;
  if (unattended(d.io))
    throw new NeedsAnswer(
      `${name} already exists in your Fly account and nobody can say whether it is this ${profile.kind} ${target}: pass --existing-apps if it is, or choose another name with --${flag}`,
    );
  profile.apps[target] = await text(d.io, "Another name", {
    problem: (value) =>
      names.problem(value) ??
      (names.apps.has(value) ? "that app exists too" : undefined),
  });
}

/** The three app and two database names, each a valid cloud name the other environment does not use. */
async function chooseNames(d: r<AccountDeps>, profile: wr<Profile>) {
  const taken = otherNames(d.repo, profile);
  const problem = (value: string) =>
    cloudNameProblem(value) ??
    (taken.has(value) ? "the other environment uses this name" : undefined);
  const rows = AppRows(
    JSON.parse(
      (await listing(d, ["fly", "apps", "list", "--json"])) ?? "[]",
    ) as unknown,
  );
  const apps = new Set(
    rows instanceof type.errors
      ? []
      : rows.map((row) => row.Name ?? row.name ?? ""),
  );
  for (const target of ["api", "relay", "workers"] as const)
    await chooseApp(d, profile, target, { apps, problem });
  profile.databases.control = await text(
    d.io,
    "Turso database name for the control database",
    { fallback: profile.databases.control, problem, flag: "control-db" },
  );
  profile.databases.relay = await text(
    d.io,
    "Turso database name for the relay's registrations",
    { fallback: profile.databases.relay, problem, flag: "relay-db" },
  );
  d.io.print(
    mark.info(
      "Fly app names are global: if one is taken by someone else, the deploy stops at create-app and you can pick another.",
    ),
  );
}

/** The owner's own domains, or the fly.dev names. A host name flag means own domains, `--fly-dev` the fly.dev names. */
async function chooseDomains(d: r<AccountDeps>, profile: wr<Profile>) {
  const question =
    "Serve the API and relay on your own domain (otherwise <app>.fly.dev)?";
  const hosts = ["api-domain", "relay-domain"].some(
    (flag) => d.io.auto?.flag(flag) !== undefined,
  );
  const dev = d.io.auto?.flag("fly-dev") === true;
  if (hosts || dev)
    announce(
      d.io,
      question,
      hosts ? "yes" : "no",
      hosts ? "--api-domain/--relay-domain" : "--fly-dev",
    );
  const own = hosts
    ? true
    : dev
      ? false
      : await confirm(d.io, question, profile.domains.api !== "");
  if (!own) {
    profile.domains = { api: "", relay: "" };
    return;
  }
  d.io.print(
    mark.warn(
      "Moving the API to another address later signs every user out. Pick it once.",
    ),
  );
  profile.domains.api = await text(d.io, "API host name", {
    fallback: profile.domains.api,
    problem: hostProblem,
    flag: "api-domain",
  });
  profile.domains.relay = await text(d.io, "Relay host name", {
    fallback: profile.domains.relay,
    problem: hostProblem,
    flag: "relay-domain",
  });
}

export async function chooseCloud(d: r<AccountDeps>, profile: wr<Profile>) {
  await chooseOrganizations(d, profile);
  await chooseNames(d, profile);
  await chooseDomains(d, profile);
}
