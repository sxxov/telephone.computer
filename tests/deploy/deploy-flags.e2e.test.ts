import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "../../scripts/deploy/backend/exec";
import {
  readSecretFile,
  secretPath,
  writeSecretEntries,
} from "../../scripts/deploy/backend/secrets";
import { helpText, parseFlags, type Flags } from "../../scripts/deploy/flags";
import { loadProfile, saveProfile } from "../../scripts/deploy/profile";
import { runCli } from "../../scripts/deploy/run";
import {
  READS,
  deployWorkspace,
  enter,
  fakeHttp,
  freshProfile,
  scriptedIo,
  type Script,
} from "../support/deploy-cli";

// `npm run deploy` with nobody at the keyboard: every answer from a flag, `--yes` for the rest, keys from the
// environment or a dotenv file (never the command line), and a stop, not a hang, where only a person can act.

const OPENAI = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789";
const OTHER_OPENAI = "sk-proj-zyxwvutsrqponmlkjihgfedcba9876543210";
const TURSO = `eyJhbGciOiJFZERTQSJ9.${"a".repeat(40)}.${"b".repeat(43)}`;
const OLD_TOKEN = `eyJhbGciOiJFZERTQSJ9.${"c".repeat(40)}.${"d".repeat(43)}`;
const WEB = "1234-web.apps.googleusercontent.com";
const GIB = 1024 ** 3;

type Space = Awaited<ReturnType<typeof deployWorkspace>>;

/** The flags of the staging example in deploy/checklist.md: no app builds, own devices, no emails, no store billing. */
const STAGING: Flags = {
  env: "staging",
  yes: true,
  ios: "skip",
  android: "skip",
  "invite-emails": false,
  "store-billing": false,
  region: "nrt",
  "turso-org": "owner",
  "turso-group": "staging",
  "fly-dev": true,
  "keys-from": ".env",
};

/** What the owner's `.env` holds: their keys, and the values this program derives itself, which it must never take. */
function dotenv(space: r<Space>, keys: r<Record<string, string>>) {
  const lines = Object.entries({
    // Derived or made by the deploy: never taken from here.
    CONTROL_DB_URL: "libsql://from-dotenv.turso.io",
    CONTROL_DB_AUTH_TOKEN: "token-from-dotenv-control-database",
    AUTH_SECRET: "auth-secret-from-dotenv-0123456789abcdef",
    FLY_API_TOKEN: "FlyV1 token-from-dotenv",
    GOOGLE_CLIENT_IDS: "from-dotenv.apps.googleusercontent.com",
    TURSO_GROUP: "group-from-dotenv",
    ...keys,
  }).map(([key, value]) => `${key}=${value}`);
  writeFileSync(join(space.repo, ".env"), `${lines.join("\n")}\n`);
}

const keysOf = (space: r<Space>) => ({
  OPENAI_API_KEY: OPENAI,
  WORKER_LLM_API_KEY: OPENAI,
  TURSO_GROUP_API_TOKEN: TURSO,
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: WEB,
  FCM_SERVICE_ACCOUNT: join(space.root, "Downloads/fcm.json"),
});

type Options = {
  dryRun?: boolean;
  script?: Script;
  interactive?: boolean;
  env?: Record<string, string>;
  failing?: readonly string[];
  reads?: readonly (readonly [string, string])[];
  freeGiB?: number;
};

async function deploy(space: r<Space>, flags: Flags, options: r<Options> = {}) {
  const conversation = scriptedIo(options.script ?? []);
  const spawned: string[] = [];
  const reads = options.reads ?? READS;
  const spawn = (command: r<Command>) => {
    const line = command.argv.join(" ");
    spawned.push(line);
    if (options.failing?.includes(line))
      return Promise.resolve({ exitCode: 1, stdout: "", stderr: "failed" });
    const read = reads.find(([prefix]) => line === prefix);
    if (read === undefined)
      return Promise.reject(new Error(`must not run: ${line}`));
    return Promise.resolve({ exitCode: 0, stdout: read[1], stderr: "" });
  };
  const kind = flags.env;
  const code = await runCli({
    args: {
      dryRun: options.dryRun ?? true,
      kind: kind === "staging" || kind === "production" ? kind : undefined,
      flags,
    },
    io: conversation.io,
    interactive: options.interactive ?? false,
    spawn,
    http: fakeHttp({
      "https://api.openai.com": 200,
      "https://api.turso.tech": 200,
    }).http,
    repo: space.repo,
    home: space.root,
    env: { ANDROID_HOME: space.sdk, JAVA_HOME: "/jdk", ...options.env },
    now: () => new Date("2026-10-23T08:00:00Z"),
    freeBytes: () => (options.freeGiB ?? 64) * GIB,
  });
  return { code, spawned, conversation, text: conversation.text() };
}

describe("a deploy run from flags", () => {
  test("staging with no app builds runs end to end from flags and --yes, with no input at all", async () => {
    const space = await deployWorkspace();
    dotenv(space, keysOf(space));
    const run = await deploy(space, STAGING);
    expect(run.code).toBe(0);
    // Nothing was asked: every answer came from a flag, a saved answer, a default or a key source.
    expect(run.conversation.asked).toEqual([]);
    for (const line of run.spawned)
      expect(READS.some(([prefix]) => prefix === line)).toBe(true);
    // The log reads like the conversation, naming where each answer came from.
    expect(run.text).toContain(
      "How will the iOS app be signed? → skip  (--ios)",
    );
    expect(run.text).toContain("→ nrt  (--region)");
    expect(run.text).toContain("→ staging  (--turso-group)");
    expect(run.text).toContain("→ no  (--fly-dev)");
    expect(run.text).toContain("Go ahead? → yes  (--yes: the default)");
    expect(run.text).toContain("OPENAI_API_KEY given by .env (--keys-from)");
    expect(run.text).toContain(
      "fly deploy --config deploy/rendered/notification-relay.fly.toml --app telephone-computer-staging-relay",
    );
    // No key reaches the log.
    for (const secret of [OPENAI, TURSO])
      expect(run.text).not.toContain(secret);
    // The answers are kept for the next run, and the keys went where the wizard puts them.
    const secrets = join(space.repo, ".secrets/staging");
    const profile = loadProfile(secrets, "staging");
    expect(profile).toMatchObject({
      ios: "skip",
      android: "skip",
      region: "nrt",
      tursoOrg: "owner",
      tursoGroup: "staging",
      flyOrg: "personal",
      domains: { api: "", relay: "" },
      features: { email: false, storeBilling: false },
    });
    const api = readSecretFile(secretPath(secrets, "api"));
    expect(api.OPENAI_API_KEY).toBe(OPENAI);
    expect(api.TURSO_GROUP_API_TOKEN).toBe(TURSO);
    expect(api.TURSO_GROUP).toBe("staging");
    expect(api.GOOGLE_CLIENT_IDS).toBe(WEB);
    // The dotenv's derived values are never taken.
    expect(api.CONTROL_DB_URL).toBeUndefined();
    expect(api.CONTROL_DB_AUTH_TOKEN).toBeUndefined();
    expect(api.AUTH_SECRET).not.toBe(
      "auth-secret-from-dotenv-0123456789abcdef",
    );
    expect(api.FLY_API_TOKEN).toBeUndefined();
  });

  test("a real run (not a dry run) from flags also needs no input", async () => {
    const space = await deployWorkspace();
    dotenv(space, keysOf(space));
    const run = await deploy(
      space,
      { ...STAGING, "deploy-backend": false },
      { dryRun: false },
    );
    expect(run.code).toBe(0);
    expect(run.conversation.asked).toEqual([]);
    expect(run.text).toContain("→ no  (--deploy-backend)");
    for (const line of run.spawned)
      expect(READS.some(([prefix]) => prefix === line)).toBe(true);
  });

  test("keys come from the environment too, and the file wins over it", async () => {
    const space = await deployWorkspace();
    dotenv(space, { ...keysOf(space), OPENAI_API_KEY: OPENAI });
    const run = await deploy(space, STAGING, {
      env: { OPENAI_API_KEY: OTHER_OPENAI, TURSO_GROUP_API_TOKEN: OLD_TOKEN },
    });
    expect(run.code).toBe(0);
    const api = readSecretFile(
      secretPath(join(space.repo, ".secrets/staging"), "api"),
    );
    expect(api.OPENAI_API_KEY).toBe(OPENAI);
    expect(api.TURSO_GROUP_API_TOKEN).toBe(TURSO);
    const bare = await deployWorkspace();
    dotenv(bare, { ...keysOf(bare), OPENAI_API_KEY: "" });
    const fromEnvironment = await deploy(bare, STAGING, {
      env: { OPENAI_API_KEY: OTHER_OPENAI },
    });
    expect(fromEnvironment.code).toBe(0);
    expect(fromEnvironment.text).toContain(
      "OPENAI_API_KEY given by the environment",
    );
    expect(
      readSecretFile(secretPath(join(bare.repo, ".secrets/staging"), "api"))
        .OPENAI_API_KEY,
    ).toBe(OTHER_OPENAI);
  });

  test("a missing required key stops the run with the list of keys, and nothing is prompted for", async () => {
    const space = await deployWorkspace();
    const {
      OPENAI_API_KEY: _api,
      TURSO_GROUP_API_TOKEN: _token,
      ...rest
    } = keysOf(space);
    dotenv(space, rest);
    const run = await deploy(space, STAGING);
    expect(run.code).toBe(3);
    expect(run.conversation.asked).toEqual([]);
    expect(run.text).toContain(
      "keys still missing: OPENAI_API_KEY, TURSO_GROUP_API_TOKEN",
    );
    // It stopped before the plan, so nothing was deployed or built; the answers so far are kept.
    expect(run.text).not.toContain("The plan for staging");
    expect(existsSync(join(space.repo, ".secrets/staging/profile.json"))).toBe(
      true,
    );
  });

  test("a wrong supplied key is refused with its reason, never kept", async () => {
    const space = await deployWorkspace();
    dotenv(space, { ...keysOf(space), OPENAI_API_KEY: "not-a-key" });
    const run = await deploy(space, STAGING);
    expect(run.code).toBe(3);
    expect(run.text).toContain("keys refused: OPENAI_API_KEY");
    expect(run.text).not.toContain("not-a-key");
    const api = readSecretFile(
      secretPath(join(space.repo, ".secrets/staging"), "api"),
    );
    expect(api.OPENAI_API_KEY).toBeUndefined();
  });

  test("--keys-from fills the token the Turso move removed, takes no derived key, and replaces a saved key only with --replace-keys", async () => {
    const space = await deployWorkspace();
    const dir = join(space.repo, ".secrets/staging");
    saveProfile(dir, {
      ...freshProfile("staging"),
      tursoOrg: "old-org",
      tursoGroup: "telephone-computer",
    });
    writeSecretEntries(secretPath(dir, "api"), {
      OPENAI_API_KEY: OTHER_OPENAI,
      TURSO_ORGANIZATION: "old-org",
      TURSO_GROUP: "telephone-computer",
      TURSO_GROUP_API_TOKEN: OLD_TOKEN,
      CONTROL_DB_URL: "libsql://old-control.turso.io",
      CONTROL_DB_AUTH_TOKEN: "token-of-the-old-control-database",
    });
    dotenv(space, keysOf(space));
    const moved = await deploy(space, STAGING);
    expect(moved.code).toBe(0);
    expect(moved.text).toContain("the Turso organization or group changed");
    expect(moved.text).toContain("TURSO_GROUP_API_TOKEN given by .env");
    let api = readSecretFile(secretPath(dir, "api"));
    expect(api.TURSO_GROUP_API_TOKEN).toBe(TURSO);
    // The saved OpenAI key stays: the file's different one replaces it only when asked to.
    expect(api.OPENAI_API_KEY).toBe(OTHER_OPENAI);
    expect(api.CONTROL_DB_URL).toBeUndefined();
    expect(api.TURSO_GROUP).toBe("staging");
    expect(moved.text).not.toContain(OLD_TOKEN);
    const replaced = await deploy(space, {
      ...STAGING,
      "replace-keys": "OPENAI_API_KEY",
    });
    expect(replaced.code).toBe(0);
    api = readSecretFile(secretPath(dir, "api"));
    expect(api.OPENAI_API_KEY).toBe(OPENAI);
  });

  test("--replace-keys refuses a derived key, and a key nothing supplies", async () => {
    const space = await deployWorkspace();
    dotenv(space, keysOf(space));
    const derived = await deploy(space, {
      ...STAGING,
      "replace-keys": "AUTH_SECRET,CONTROL_DB_URL",
    });
    expect(derived.code).toBe(2);
    expect(derived.text).toContain("--replace-keys AUTH_SECRET: not a key");
    expect(derived.text).toContain("--replace-keys CONTROL_DB_URL: not a key");
    const absent = await deploy(space, {
      ...STAGING,
      "replace-keys": "EMAIL_API_KEY",
    });
    expect(absent.code).toBe(2);
    expect(absent.text).toContain("nothing supplies a new value");
  });

  test("the licensing gate is not passed by --yes, only by its own flag", async () => {
    const space = await deployWorkspace();
    dotenv(space, {
      ...keysOf(space),
      TELEPHONE_GOOGLE_SERVICES_JSON: join(
        space.root,
        "Downloads/google-services.json",
      ),
    });
    const aab: Flags = {
      ...STAGING,
      android: "aab",
      audience: "others",
      "android-client-created": true,
    };
    const held = await deploy(space, aab);
    expect(held.code).toBe(0);
    expect(held.conversation.asked).toEqual([]);
    expect(held.text).toContain("Before the app goes to anyone else");
    expect(held.text).toContain(
      "(Enter keeps the builds for your own devices)",
    );
    expect(held.text).toContain("builds stay on this Mac; nothing is uploaded");
    expect(held.text).not.toContain("→ licensing review done");
    expect(
      loadProfile(join(space.repo, ".secrets/staging"), "staging").audience,
    ).toBe("own");
    const passed = await deploy(space, {
      ...aab,
      "licensing-review-done": true,
    });
    expect(passed.code).toBe(0);
    expect(passed.text).toContain(
      "→ licensing review done  (--licensing-review-done)",
    );
    expect(passed.text).not.toContain("nothing is uploaded");
    expect(
      loadProfile(join(space.repo, ".secrets/staging"), "staging").audience,
    ).toBe("others");
  });
});

describe("a run nobody can ask", () => {
  test("with standard input not a terminal and no answer, it stops at once and names the question and the flag", async () => {
    const space = await deployWorkspace();
    const first = await deploy(space, {});
    expect(first.code).toBe(3);
    expect(first.conversation.asked).toEqual([]);
    expect(first.text).toContain("Which environment?");
    expect(first.text).toContain("--env <staging|production>");
    expect(first.text).toContain("--yes");
    const second = await deploy(space, { env: "staging" });
    expect(second.code).toBe(3);
    expect(second.conversation.asked).toEqual([]);
    expect(second.text).toContain("How will the iOS app be signed?");
    expect(second.text).toContain("--ios <free|paid|skip>");
    expect(second.text).toContain("take the default (free)");
  });

  test("a pause that waits on the owner prints what to do and stops, instead of waiting", async () => {
    const space = await deployWorkspace();
    dotenv(space, keysOf(space));
    const login = await deploy(space, STAGING, {
      failing: ["fly auth whoami"],
    });
    expect(login.code).toBe(3);
    expect(login.text).toContain("fly auth login");
    expect(login.text).toContain("this needs you");
    const group = await deploy(space, {
      ...STAGING,
      "turso-group": "brandnew",
    });
    expect(group.code).toBe(3);
    expect(group.text).toContain("turso group create brandnew");
    expect(group.text).toContain("When the group exists");
    expect(group.text).toContain("this needs you");
    const tools = await deploy(
      space,
      { ...STAGING, android: "apk" },
      { freeGiB: 1 },
    );
    expect(tools.code).toBe(3);
    expect(tools.text).toContain("free disk for the android build");
    expect(tools.text).toContain(
      "tools are missing and nobody can install them",
    );
    expect(tools.conversation.asked).toEqual([]);
  });

  test("an app that already exists in the account is this environment's only when --existing-apps says so", async () => {
    const space = await deployWorkspace();
    dotenv(space, keysOf(space));
    const reads = READS.map(([prefix, output]) =>
      prefix === "fly apps list --json"
        ? ([prefix, '[{"Name":"telephone-computer-staging-api"}]'] as const)
        : ([prefix, output] as const),
    );
    const held = await deploy(space, STAGING, { reads });
    expect(held.code).toBe(3);
    expect(held.text).toContain("pass --existing-apps if it is");
    const rerun = await deploy(
      space,
      { ...STAGING, "existing-apps": true },
      { reads },
    );
    expect(rerun.code).toBe(0);
    expect(rerun.text).toContain("→ yes  (--existing-apps)");
  });
});

describe("a flag that cannot be used", () => {
  test("an invalid value is refused with the rule the question applies, before anything is asked or saved", async () => {
    const space = await deployWorkspace();
    const ios = await deploy(space, { ...STAGING, ios: "nope" });
    expect(ios.code).toBe(2);
    expect(ios.text).toContain(
      "cannot use --ios nope: one of free, paid, skip",
    );
    const many = await deploy(space, {
      ...STAGING,
      region: "NRT",
      "api-app": "Bad_Name",
      "store-slots": "9",
      "fly-dev": true,
      "api-domain": "not a host",
    });
    expect(many.code).toBe(2);
    for (const problem of [
      "--region NRT: a three-letter Fly region code",
      "--api-app Bad_Name: lowercase letters",
      "--store-slots 9: a number from 1 to 5",
      "--api-domain not a host: a host name like api.example.com",
      "--fly-dev contradicts --api-domain",
    ])
      expect(many.text).toContain(problem);
    expect(many.conversation.asked).toEqual([]);
    expect(existsSync(join(space.repo, ".secrets"))).toBe(false);
    const missing = await deploy(space, {
      ...STAGING,
      "keys-from": "nope.env",
    });
    expect(missing.code).toBe(2);
    expect(missing.text).toContain("--keys-from nope.env: cannot read");
  });

  test("a value the account does not offer is refused when its question is reached", async () => {
    const space = await deployWorkspace();
    dotenv(space, keysOf(space));
    const run = await deploy(space, { ...STAGING, "fly-org": "nowhere" });
    expect(run.code).toBe(2);
    expect(run.text).toContain("--fly-org nowhere is not one of: personal");
  });

  test("an unknown flag, a missing value and a contradiction are refused by the parser", () => {
    expect(parseFlags(["--bogus"])).toContain("--bogus");
    expect(typeof parseFlags(["--ios"])).toBe("string");
    expect(parseFlags(["--invite-emails", "--no-invite-emails"])).toContain(
      "contradict",
    );
    expect(
      parseFlags(["--yes", "--no-invite-emails", "--ios", "free"]),
    ).toEqual({ yes: true, "invite-emails": false, ios: "free" });
    expect(parseFlags(["-y"])).toEqual({ yes: true });
  });

  test("--help lists every flag of the example, grouped by step", () => {
    const help = helpText();
    for (const heading of [
      "The run:",
      "Step 1 — What to build:",
      "Step 4 — Cloud names:",
      "Step 5 — Keys and credentials:",
      "Step 6 — Check the plan:",
      "Step 7 — Deploy the backend:",
      "Step 8 — Build the apps:",
    ])
      expect(help).toContain(heading);
    for (const flag of Object.keys(STAGING))
      expect(help).toContain(`--${flag}`);
    expect(help).toContain("--no-invite-emails");
    expect(help).toContain("Keys are never flags");
  });
});

describe("flags and questions together", () => {
  test("on a terminal a flag answers its own question and the rest are still asked", async () => {
    const space = await deployWorkspace();
    const run = await deploy(
      space,
      { env: "staging", ios: "skip" },
      {
        interactive: true,
        script: [enter("What should the Android build make?")],
      },
    );
    // The second question has no scripted answer, so the run stops there: the first answer was the flag's.
    expect(run.code).toBe(1);
    expect(run.conversation.asked).toHaveLength(2);
    expect(run.conversation.asked[0]?.context).toContain(
      "How will the iOS app be signed? → skip  (--ios)",
    );
    expect(run.conversation.asked[0]?.context).toContain(
      "What should the Android build make?",
    );
  });
});
