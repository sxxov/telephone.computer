import { parseArgs } from "node:util";
import { CATALOG } from "./credentials/catalog";
import {
  cloudNameProblem,
  hostProblem,
  regionProblem,
  slotsProblem,
  slugProblem,
} from "./rules";

// Every answer the interactive deploy asks for has a flag, so the whole run can be given its answers on the command
// line (deploy/checklist.md, "Run without questions"). This table is the one list: `--help` is printed from it, the
// parser is built from it, and a flag's value is checked with the same rule the question applies to a typed answer.
// Keys and tokens are never flags: a value on the command line shows up in `ps` and in shell history.

/** The eight steps of the deploy, as the run prints them and as `--help` groups the flags. */
export const STEP_TITLES = [
  "What to build",
  "Tools on this Mac",
  "Your Fly.io and Turso logins",
  "Cloud names",
  "Keys and credentials",
  "Check the plan",
  "Deploy the backend",
  "Build the apps",
] as const;

type Spec = {
  name: string;
  /** `value`: --name <value>. `yes-no`: --name or --no-name. `switch`: --name alone. */
  kind: "value" | "yes-no" | "switch";
  /** The values a `value` flag takes, as `--help` shows them. */
  hint?: string;
  /** The step whose question it answers (1 to 8), or 0 for the run as a whole. */
  step: number;
  help: string;
  /** Why a value cannot be used, or undefined when it can. */
  check?: (value: string) => string | undefined;
};

type Check = (value: string) => string | undefined;

const oneOf = (values: readonly string[]): Check => {
  return (value) =>
    values.includes(value) ? undefined : `one of ${values.join(", ")}`;
};

const valued = (
  step: number,
  name: string,
  hint: string,
  help: string,
  check?: Check,
): Spec => ({
  name,
  kind: "value",
  hint,
  step,
  help,
  ...(check === undefined ? {} : { check }),
});
const yesNo = (step: number, name: string, help: string): Spec => ({
  name,
  kind: "yes-no",
  step,
  help,
});
const word = (step: number, name: string, help: string): Spec => ({
  name,
  kind: "switch",
  step,
  help,
});

const FLAGS: readonly Spec[] = [
  valued(
    0,
    "env",
    "staging|production",
    "the environment; without it the first question asks (--yes takes staging)",
    oneOf(["staging", "production"]),
  ),
  word(
    0,
    "dry-run",
    "ask everything and save the answers, but create nothing and build nothing; print what would run",
  ),
  word(
    0,
    "yes",
    "answer every question no flag answers with its default or saved answer (what Enter does), say yes to the go-aheads, and stop where only you can act (-y)",
  ),
  word(0, "help", "print this list"),
  valued(
    1,
    "ios",
    "free|paid|skip",
    "how the iOS app is signed",
    oneOf(["free", "paid", "skip"]),
  ),
  valued(
    1,
    "android",
    "apk|aab|both|skip",
    "what the Android build makes",
    oneOf(["apk", "aab", "both", "skip"]),
  ),
  valued(
    1,
    "audience",
    "own|others",
    "who the builds are for (others needs --licensing-review-done)",
    oneOf(["own", "others"]),
  ),
  yesNo(1, "invite-emails", "send invite emails (needs a Resend key)"),
  yesNo(1, "store-billing", "sell plans through the App Store / Google Play"),
  valued(
    1,
    "store-slots",
    "1-5",
    "how many store slots exist in the store consoles",
    slotsProblem,
  ),
  yesNo(1, "ios-push", "set up the APNs key for iOS push (paid iOS only)"),
  valued(
    4,
    "fly-org",
    "slug",
    "the Fly organization the apps live in",
    slugProblem,
  ),
  valued(4, "region", "code", "the Fly region, three letters", regionProblem),
  valued(4, "turso-org", "slug", "the Turso organization", slugProblem),
  valued(
    4,
    "turso-group",
    "name",
    "the Turso group: one the account lists is used, any other is a new group you create while the run waits",
    slugProblem,
  ),
  word(
    4,
    "existing-apps",
    "an app that already exists in your Fly account under the chosen name is this environment's (a rerun needs it)",
  ),
  valued(4, "api-app", "name", "the Fly app of the API", cloudNameProblem),
  valued(
    4,
    "relay-app",
    "name",
    "the Fly app of the notification relay",
    cloudNameProblem,
  ),
  valued(
    4,
    "workers-app",
    "name",
    "the Fly app of the worker image",
    cloudNameProblem,
  ),
  valued(
    4,
    "control-db",
    "name",
    "the Turso database of the control database",
    cloudNameProblem,
  ),
  valued(
    4,
    "relay-db",
    "name",
    "the Turso database of the relay's registrations",
    cloudNameProblem,
  ),
  valued(
    4,
    "api-domain",
    "host",
    "serve the API on your own domain (moving it later signs every user out)",
    hostProblem,
  ),
  valued(
    4,
    "relay-domain",
    "host",
    "serve the relay on your own domain",
    hostProblem,
  ),
  word(4, "fly-dev", "serve the API and relay on their <app>.fly.dev names"),
  valued(
    5,
    "keys-from",
    "file",
    "a dotenv file (like .env) that supplies the keys the wizard asks for; it fills a missing key, and never a derived one",
  ),
  valued(
    5,
    "replace-keys",
    "KEY,KEY",
    "keys whose saved value the supplied one replaces (otherwise a saved key is kept)",
  ),
  word(
    6,
    "licensing-review-done",
    "type the licensing phrase: the connector licensing review is done, so builds may go to testers and stores",
  ),
  yesNo(6, "go-ahead", "the plan is right (--yes says yes)"),
  yesNo(
    7,
    "deploy-backend",
    "deploy the backend now (no skips to the app builds)",
  ),
  valued(
    8,
    "android-key",
    "create|existing",
    "make a new Android upload key, or use one you have (--android-keystore; its password in ANDROID_UPLOAD_STORE_PASSWORD)",
    oneOf(["create", "existing"]),
  ),
  valued(
    8,
    "android-keystore",
    "file",
    "the existing upload key's keystore file",
  ),
  valued(8, "android-key-alias", "alias", "the existing upload key's alias"),
  yesNo(
    8,
    "android-client-created",
    "the Android OAuth client for the upload key's SHA-1 is created",
  ),
  yesNo(
    8,
    "testflight-upload",
    "upload the paid iOS build to App Store Connect for TestFlight",
  ),
  yesNo(8, "airdrop", "open AirDrop to send the SideStore zip to your iPhone"),
];

/** What the command line said: a switch or a yes/no flag is a boolean, anything else a string. */
export type Flags = Readonly<Record<string, string | boolean>>;

const specOf = (name: string) => FLAGS.find((spec) => spec.name === name);

/** A flag as a message writes it: `--ios <free|paid|skip>`, `--go-ahead or --no-go-ahead`, `--fly-dev`. */
export function usageOf(name: string): string {
  const spec = specOf(name);
  if (spec?.kind === "yes-no") return `--${name} or --no-${name}`;
  return spec?.kind === "value"
    ? `--${name} <${spec.hint ?? "value"}>`
    : `--${name}`;
}

type Option = { type: "string" | "boolean"; short?: string };

function optionsOf(): Record<string, Option> {
  const options: Record<string, Option> = {};
  for (const spec of FLAGS) {
    if (spec.kind === "value") options[spec.name] = { type: "string" };
    else if (spec.kind === "switch")
      options[spec.name] =
        spec.name === "yes"
          ? { type: "boolean", short: "y" }
          : { type: "boolean" };
    else {
      options[spec.name] = { type: "boolean" };
      options[`no-${spec.name}`] = { type: "boolean" };
    }
  }
  return options;
}

/** The command line as flags, or why it cannot be read (an unknown flag, a missing value, `--x` with `--no-x`). */
export function parseFlags(argv: readonly string[]): Flags | string {
  let values: Record<string, string | boolean | undefined>;
  try {
    values = parseArgs({
      args: [...argv],
      options: optionsOf(),
      strict: true,
    }).values;
  } catch (error) {
    if (error instanceof TypeError) return error.message;
    throw error;
  }
  const flags: Record<string, string | boolean> = {};
  for (const spec of FLAGS) {
    if (spec.kind !== "yes-no") {
      const given = values[spec.name];
      if (given !== undefined && given !== false) flags[spec.name] = given;
      continue;
    }
    const on = values[spec.name] === true;
    const off = values[`no-${spec.name}`] === true;
    if (on && off)
      return `--${spec.name} and --no-${spec.name} contradict each other`;
    if (on || off) flags[spec.name] = on;
  }
  return flags;
}

/** The comma-separated keys of `--replace-keys`. */
export const replacedKeys = (flags: Flags): string[] =>
  String(flags["replace-keys"] ?? "")
    .split(",")
    .filter((key) => key !== "");

/** The flags whose values cannot be used, one line each; empty when the command line is sound. */
export function flagProblems(flags: Flags): string[] {
  const problems = FLAGS.flatMap((spec) => {
    const given = flags[spec.name];
    if (typeof given !== "string") return [];
    const why = given === "" ? "needs a value" : spec.check?.(given);
    return why === undefined ? [] : [`--${spec.name} ${given}: ${why}`];
  });
  const catalog = new Set(CATALOG.map((credential) => credential.key));
  for (const key of replacedKeys(flags))
    if (!catalog.has(key))
      problems.push(
        `--replace-keys ${key}: not a key the owner supplies (derived values are rewritten on every run)`,
      );
  if (
    flags["fly-dev"] === true &&
    (flags["api-domain"] !== undefined || flags["relay-domain"] !== undefined)
  )
    problems.push("--fly-dev contradicts --api-domain and --relay-domain");
  return problems;
}

/** The steps that ask nothing a flag could answer, and what an unattended run does there. */
const NO_QUESTIONS: Record<number, string> = {
  2: "a missing tool stops an unattended run with the install commands; leave the app builds out with --ios skip --android skip",
  3: "your Fly.io and Turso logins are yours: an unattended run that is not logged in prints the commands and stops",
};

/** `--help`: every flag, grouped by the step whose question it answers. */
export function helpText(): string {
  const lines = [
    "Usage: npm run deploy -- [flags]",
    "Deploys telephone.computer step by step: it checks this Mac, asks for the cloud names and every key (explaining how",
    "to get each one), deploys the backend to Fly.io and Turso, and builds the Android and iOS apps.",
    "",
    "With no flags it asks every question. A flag answers its question without asking, and --yes takes the default of",
    "every other (Enter's answer). When nobody can be asked (--yes, or standard input is not a terminal), a question with",
    "no answer stops the run and names the flag that answers it.",
    "Exit codes: 0 done, 1 stopped, 2 a flag cannot be used, 3 the run needs an answer, a key or you.",
    "Keys are never flags (a value on the command line shows in `ps` and in shell history). They come from .secrets/<env>/,",
    "from an environment variable with the key's own name, or from --keys-from <dotenv file>.",
  ];
  const heading = (step: number) =>
    step === 0 ? "The run" : `Step ${step} — ${STEP_TITLES[step - 1]}`;
  for (const step of [0, ...STEP_TITLES.map((_title, index) => index + 1)]) {
    const specs = FLAGS.filter((spec) => spec.step === step);
    const note = NO_QUESTIONS[step];
    if (specs.length === 0 && note !== undefined)
      lines.push("", `${heading(step)}:`, `  no flag: ${note}`);
    if (specs.length === 0) continue;
    lines.push("", `${heading(step)}:`);
    for (const spec of specs) {
      const usage =
        spec.kind === "yes-no"
          ? `--${spec.name} | --no-${spec.name}`
          : usageOf(spec.name);
      lines.push(`  ${usage}`, `      ${spec.help}`);
    }
  }
  lines.push("", "The step-by-step checklist is deploy/checklist.md.");
  return lines.join("\n");
}
