import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "../../scripts/deploy/backend/exec";
import {
  readSecretFile,
  secretPath,
  writeSecretEntries,
} from "../../scripts/deploy/backend/secrets";
import { loadProfile, saveProfile } from "../../scripts/deploy/profile";
import { runCli } from "../../scripts/deploy/run";
import {
  enter,
  fakeHttp,
  freshProfile,
  scriptedIo,
  writeGoogleServices,
  writeServiceAccount,
  type Script,
} from "../support/deploy-cli";
import { makeTempDir } from "../support/tmp";

// `npm run deploy --dry-run` end to end: the whole conversation for staging and for production, against a fake Fly and
// Turso account and toolchain. A dry run reads the account and checks the credentials, saves the answers, and runs no
// command that changes the account or builds anything.

const OPENAI = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789";
const WORKER = "sk-proj-zyxwvutsrqponmlkjihgfedcba9876543210";
const TURSO = `eyJhbGciOiJFZERTQSJ9.${"a".repeat(40)}.${"b".repeat(43)}`;
const OLD_TOKEN = `eyJhbGciOiJFZERTQSJ9.${"c".repeat(40)}.${"d".repeat(43)}`;

/** What the fake toolchain and account print for the read-only commands the deploy makes. */
const READS: readonly (readonly [string, string])[] = [
  ["git --version", "git version 2.51.0"],
  ["fly version", "fly v0.4.118 darwin/arm64"],
  ["turso --version", "turso version v1.0.11"],
  ["go version", "go version go1.27.1 darwin/arm64"],
  ["gomobile version", "gomobile version +7d8"],
  ["xcodebuild -version", "Xcode 27.1\nBuild version 27B1"],
  ["pod --version", "1.17.0"],
  ["zip -v", "Zip 3.0"],
  ["java -version", ""],
  ["keytool -help", ""],
  ["fly auth whoami", "owner@example.com"],
  ["turso auth whoami", "owner"],
  ["fly orgs list --json", '{"personal":"Owner"}'],
  ["turso org list", "NAME   SLUG\nOwner  owner"],
  [
    "turso group list",
    "NAME        LOCATIONS\nstaging     aws-ap-northeast-1\nproduction  aws-ap-northeast-1",
  ],
  ["fly apps list --json", '[{"Name":"telephone-computer"}]'],
  ["git status --porcelain --untracked-files=no", ""],
];

async function workspace() {
  const root = await makeTempDir("deploy-cli-");
  const repo = join(root, "repo");
  const sdk = join(root, "Android/sdk");
  mkdirSync(join(sdk, "ndk/27.1.12297006"), { recursive: true });
  mkdirSync(join(repo, "packages/client/messenger"), { recursive: true });
  writeFileSync(
    join(repo, "packages/client/messenger/app.config.ts"),
    'const config = { version: "0.1.0" };\n',
  );
  writeFileSync(
    join(repo, ".env.example"),
    "EXPO_PUBLIC_SENTRY_DSN_MESSENGER=https://abc123@o1.ingest.us.sentry.io/42\n",
  );
  writeServiceAccount(
    join(root, "Downloads/fcm.json"),
    "push@owner-project.iam.gserviceaccount.com",
  );
  writeGoogleServices(
    join(root, "Downloads/google-services.json"),
    "computer.telephone.messenger",
  );
  return { root, repo, sdk };
}

type Space = Awaited<ReturnType<typeof workspace>>;

async function deploy(
  space: r<Space>,
  kind: "staging" | "production" | undefined,
  script: r<Script>,
) {
  const conversation = scriptedIo(script);
  const spawned: string[] = [];
  const spawn = (command: r<Command>) => {
    const line = command.argv.join(" ");
    spawned.push(line);
    const read = READS.find(([prefix]) => line === prefix);
    if (read === undefined)
      return Promise.reject(new Error(`a dry run must not run: ${line}`));
    return Promise.resolve({ exitCode: 0, stdout: read[1], stderr: "" });
  };
  const code = await runCli({
    args: { dryRun: true, kind },
    io: conversation.io,
    spawn,
    http: fakeHttp({
      "https://api.openai.com": 200,
      "https://api.turso.tech": 200,
    }).http,
    repo: space.repo,
    home: space.root,
    env: { ANDROID_HOME: space.sdk, JAVA_HOME: "/jdk" },
    now: () => new Date("2026-10-23T08:00:00Z"),
    freeBytes: () => 64 * 1024 ** 3,
  });
  expect(conversation.pending).toEqual([]);
  return { code, spawned, text: conversation.text() };
}

const cloud: Script = [
  enter("Fly organization the apps live in"),
  enter("Fly region"),
  enter("Turso organization"),
  enter("Make a new Turso group instead"),
  enter("Turso group for the databases"),
  enter("Fly app name for the API"),
  enter("Fly app name for the notification relay"),
  enter("Fly app name for the worker image"),
  enter("Turso database name for the control database"),
  enter("Turso database name for the relay's registrations"),
  enter("Serve the API and relay on your own domain"),
];

const google = (space: r<Space>): Script => [
  ["Turso Platform API token", TURSO],
  ["Google OAuth web client id", "1234-web.apps.googleusercontent.com"],
  ["Google OAuth iOS client id", "1234-ios.apps.googleusercontent.com"],
  ["Firebase service account key", join(space.root, "Downloads/fcm.json")],
  ["google-services.json", join(space.root, "Downloads/google-services.json")],
];

describe("npm run deploy -- --dry-run", () => {
  test("staging: asks everything once, saves it, and lists the deploy and the builds without running them", async () => {
    const space = await workspace();
    const run = await deploy(space, undefined, [
      enter("Which environment?"),
      enter("How will the iOS app be signed?"),
      enter("What should the Android build make?"),
      enter("Send invite emails"),
      ...cloud,
      ["OpenAI API key (the API's own)", OPENAI],
      enter("OpenAI key for worker jobs"),
      ...google(space),
      enter("Sentry DSN for the app"),
      enter("Go ahead?"),
      enter("Deploy the backend now"),
      enter("Android upload key"),
    ]);
    expect(run.code).toBe(0);
    // Only reads ran; the deploy and the builds were listed.
    for (const line of run.spawned)
      expect(READS.some(([prefix]) => prefix === line)).toBe(true);
    expect(run.text).toContain(
      "fly deploy --config deploy/rendered/notification-relay.fly.toml --app telephone-computer-staging-relay",
    );
    expect(run.text).toContain("CODE_SIGNING_ALLOWED=NO");
    expect(run.text).toContain("./gradlew :app:assembleRelease");
    expect(run.text).toContain("telephone-computer-staging-0.1.0-");
    expect(run.text).toContain("No push notifications");
    expect(run.text).toContain("SideStore > My Apps > +");
    expect(run.text).not.toContain(OPENAI);
    expect(run.text).not.toContain(TURSO);
    // The answers are kept for the next run.
    const secrets = join(space.repo, ".secrets/staging");
    const profile = loadProfile(secrets, "staging");
    expect(profile.ios).toBe("free");
    expect(profile.apps.api).toBe("telephone-computer-staging-api");
    expect(profile.flyOrg).toBe("personal");
    expect(profile.region).toBe("nrt");
    expect(profile.tursoGroup).toBe("staging");
    const app = readFileSync(join(secrets, "app.env"), "utf8");
    expect(app).toContain("EXPO_PUBLIC_APPLE_SIGN_IN=0");
    expect(app).toContain("EXPO_PUBLIC_PILOT_GRANTS=1");
    expect(app).toContain(
      "EXPO_PUBLIC_CONTROL_URL=https://telephone-computer-staging-api.fly.dev",
    );
    expect(readFileSync(join(secrets, "api.env"), "utf8")).toContain(
      "TURSO_ORGANIZATION=owner",
    );
  });

  test("production asks no spending phrase, only the plan, and declining the plan creates nothing", async () => {
    const space = await workspace();
    const run = await deploy(space, "production", [
      enter("How will the iOS app be signed?"),
      ["What should the Android build make?", "1"],
      enter("Send invite emails"),
      ...cloud,
      ["OpenAI API key (the API's own)", OPENAI],
      ["OpenAI key for worker jobs", OPENAI],
      ["separate restricted key", WORKER],
      enter("Monthly OpenAI budget"),
      ...google(space),
      enter("Sentry DSN for the app"),
      enter("Enterprise contact address"),
      ["Go ahead?", "n"],
    ]);
    expect(run.code).toBe(1);
    expect(run.text).not.toContain("I approve production spending");
    expect(run.text).not.toContain("Production is a spending decision");
    expect(run.text).toContain("The plan for production");
    expect(run.text).toContain("region nrt");
    expect(run.text).not.toContain("DRY RUN");
    for (const line of run.spawned)
      expect(READS.some(([prefix]) => prefix === line)).toBe(true);
    const profile = loadProfile(
      join(space.repo, ".secrets/production"),
      "production",
    );
    expect(profile.apps.api).toBe("telephone-computer-api");
    expect(profile.region).toBe("nrt");
    expect(profile.tursoGroup).toBe("production");
    expect(existsSync(join(space.repo, ".secrets/staging"))).toBe(false);
  });

  test("moving staging to a new Turso organization and group asks for a new group token and forgets the old databases' credentials", async () => {
    const space = await workspace();
    const dir = join(space.repo, ".secrets/staging");
    saveProfile(dir, {
      ...freshProfile("staging"),
      region: "sin",
      tursoOrg: "old-org",
      tursoGroup: "telephone-computer",
    });
    writeSecretEntries(secretPath(dir, "api"), {
      TURSO_ORGANIZATION: "old-org",
      TURSO_GROUP: "telephone-computer",
      TURSO_GROUP_API_TOKEN: OLD_TOKEN,
      CONTROL_DB_URL: "libsql://old-control.turso.io",
      CONTROL_DB_AUTH_TOKEN: "token-of-the-old-control-database",
    });
    writeSecretEntries(secretPath(dir, "relay"), {
      REGISTRATION_DB_URL: "libsql://old-relay.turso.io",
      REGISTRATION_DB_AUTH_TOKEN: "token-of-the-old-relay-database",
    });
    const run = await deploy(space, "staging", [
      enter("How will the iOS app be signed?"),
      enter("What should the Android build make?"),
      enter("Send invite emails"),
      enter("Fly organization the apps live in"),
      ["saved answer is sin", "nrt"],
      enter("Turso organization"),
      enter("Make a new Turso group instead"),
      enter("Turso group for the databases"),
      enter("Fly app name for the API"),
      enter("Fly app name for the notification relay"),
      enter("Fly app name for the worker image"),
      enter("Turso database name for the control database"),
      enter("Turso database name for the relay's registrations"),
      enter("Serve the API and relay on your own domain"),
      ["OpenAI API key (the API's own)", OPENAI],
      enter("OpenAI key for worker jobs"),
      // Asked afresh, not offered as a saved one to keep.
      ["Turso Platform API token", TURSO],
      ["Google OAuth web client id", "1234-web.apps.googleusercontent.com"],
      ["Google OAuth iOS client id", "1234-ios.apps.googleusercontent.com"],
      ["Firebase service account key", join(space.root, "Downloads/fcm.json")],
      [
        "google-services.json",
        join(space.root, "Downloads/google-services.json"),
      ],
      enter("Sentry DSN for the app"),
      ["Go ahead?", "n"],
    ]);
    expect(run.code).toBe(1);
    expect(run.text).toContain("the Turso organization or group changed");
    expect(run.text).toContain("group staging");
    const profile = loadProfile(dir, "staging");
    expect(profile.region).toBe("nrt");
    expect(profile.tursoGroup).toBe("staging");
    expect(profile.tursoOrg).toBe("owner");
    const api = readSecretFile(secretPath(dir, "api"));
    expect(api.TURSO_GROUP_API_TOKEN).toBe(TURSO);
    expect(api.TURSO_GROUP).toBe("staging");
    expect(api.TURSO_ORGANIZATION).toBe("owner");
    expect(api.CONTROL_DB_URL).toBeUndefined();
    expect(api.CONTROL_DB_AUTH_TOKEN).toBeUndefined();
    expect(readSecretFile(secretPath(dir, "relay")).REGISTRATION_DB_URL).toBe(
      undefined,
    );
    expect(run.text).not.toContain(OLD_TOKEN);
  });
});
