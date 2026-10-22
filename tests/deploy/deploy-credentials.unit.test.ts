import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { CATALOG } from "../../scripts/deploy/credentials/catalog";
import { runCredentialWizard } from "../../scripts/deploy/credentials/wizard";
import { openVault, PLACE_FILES } from "../../scripts/deploy/credentials/vault";
import type { Profile } from "../../scripts/deploy/profile";
import { SECRETS_MANIFEST } from "../../scripts/secrets-manifest";
import {
  enter,
  fakeHttp,
  freshProfile,
  scriptedIo,
  writeGoogleServices,
  writeServiceAccount,
  type Script,
} from "../support/deploy-cli";
import { read } from "../support/deploy-files";
import { makeTempDir } from "../support/tmp";

// The credential wizard of `npm run deploy`: what the owner sees for each credential, what it keeps and where, and
// that a secret is never printed.

const OPENAI = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789";
const OTHER_OPENAI = "sk-proj-zyxwvutsrqponmlkjihgfedcba9876543210";
const TURSO = `eyJhbGciOiJFZERTQSJ9.${"a".repeat(40)}.${"b".repeat(43)}`;
const WEB = "1234-web.apps.googleusercontent.com";
const IOS = "1234-ios.apps.googleusercontent.com";
const NOW = new Date("2026-10-23T08:00:00Z");

async function workspace() {
  const root = await makeTempDir("deploy-credentials-");
  const repo = join(root, "repo");
  const downloads = join(root, "My Downloads");
  mkdirSync(repo, { recursive: true });
  writeFileSync(
    join(repo, ".env.example"),
    "EXPO_PUBLIC_SENTRY_DSN_MESSENGER=https://abc123@o1.ingest.us.sentry.io/42\n",
  );
  writeServiceAccount(
    join(downloads, "fcm.json"),
    "push@owner-project.iam.gserviceaccount.com",
  );
  writeGoogleServices(
    join(downloads, "google-services.json"),
    "computer.telephone.messenger",
  );
  return { root, repo, downloads, secretsDir: join(repo, ".secrets/staging") };
}

type Space = Awaited<ReturnType<typeof workspace>>;

function staging(changes: r<Partial<Profile>> = {}): Profile {
  return {
    ...freshProfile("staging"),
    tursoOrg: "owner",
    ...changes,
  } as Profile;
}

async function wizard(
  space: r<Space>,
  profile: wr<Profile>,
  script: r<Script>,
  statuses: r<Record<string, number>> = {},
  refused: readonly string[] = [],
) {
  const conversation = scriptedIo(script);
  const vault = openVault(space.secretsDir);
  const http = fakeHttp(
    {
      "https://api.openai.com": 200,
      "https://api.turso.tech": 200,
      ...statuses,
    },
    refused,
  );
  await runCredentialWizard({
    io: conversation.io,
    vault,
    context: {
      profile,
      repo: space.repo,
      http: http.http,
      saved: (key) => vault.get(key, ["api", "relay", "app", "signing"]),
    },
    profile,
    home: space.root,
    now: () => NOW,
  });
  expect(conversation.pending).toEqual([]);
  return { ...conversation, vault, calls: http.calls };
}

/** The answers of a first staging run: a free Apple account, an APK, no optional features. */
const firstRun = (space: r<Space>): Script => [
  ["OpenAI API key (the API's own)", "not-a-key"],
  ["starts with sk-", OPENAI],
  ["OpenAI key for worker jobs", ""],
  ["Turso Platform API token", TURSO],
  ["Google OAuth web client id", WEB],
  ["Google OAuth iOS client id", IOS],
  ["Firebase service account key", `'${join(space.downloads, "fcm.json")}'`],
  [
    "google-services.json",
    join(space.downloads, "google-services.json").replace(/ /g, "\\ "),
  ],
  ["Sentry DSN for the app", ""],
];

describe("a first run", () => {
  test("explains how to get each credential, checks it, and keeps it owner-only in its place", async () => {
    const space = await workspace();
    const profile = staging();
    const run = await wizard(space, profile, firstRun(space));
    const text = run.text();
    expect(text).toContain("How to get it");
    expect(text).toContain("https://platform.openai.com/api-keys");
    expect(text).toContain("an OpenAI secret key starts with sk-");
    // Secrets are typed hidden, and no value is ever printed.
    expect(
      run.asked.find((q) =>
        q.context.includes("OpenAI API key (the API's own)"),
      )?.hidden,
    ).toBe(true);
    for (const secret of [OPENAI, TURSO, "PRIVATE KEY"])
      expect(text).not.toContain(secret);
    expect(text).toContain(
      "push@owner-project.iam.gserviceaccount.com (project owner-project)",
    );
    // Each value is in its own file, and each file is owner-only.
    expect(run.vault.get("OPENAI_API_KEY", ["api"])).toBe(OPENAI);
    expect(run.vault.get("WORKER_LLM_API_KEY", ["api"])).toBe(OPENAI);
    expect(run.vault.get("TURSO_GROUP_API_TOKEN", ["api"])).toBe(TURSO);
    expect(run.vault.get("EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID", ["app"])).toBe(
      WEB,
    );
    expect(
      JSON.parse(run.vault.get("FCM_SERVICE_ACCOUNT", ["relay"])).client_email,
    ).toBe("push@owner-project.iam.gserviceaccount.com");
    const copy = run.vault.get("TELEPHONE_GOOGLE_SERVICES_JSON", ["app"]);
    expect(copy).toBe(join(space.secretsDir, "google-services.json"));
    for (const file of [
      ...Object.values(PLACE_FILES).filter((f) => f !== "signing.env"),
      "google-services.json",
    ])
      expect(statSync(join(space.secretsDir, file)).mode & 0o777).toBe(0o600);
    expect(statSync(space.secretsDir).mode & 0o777).toBe(0o700);
    // Live checks sent each key only to its own service.
    expect(run.calls.map((call) => new URL(call.url).host)).toEqual([
      "api.openai.com",
      "api.openai.com",
      "api.turso.tech",
    ]);
    expect(Object.keys(profile.confirmed).sort()).toContain(
      "TURSO_GROUP_API_TOKEN",
    );
  });

  test("a second run shows what is saved, without its value, and keeps it on Enter", async () => {
    const space = await workspace();
    await wizard(space, staging(), firstRun(space));
    const profile = staging();
    const again = await wizard(
      space,
      profile,
      Array.from({ length: 8 }, () => enter("Is this still the right one?")),
    );
    const text = again.text();
    expect(text).not.toContain("How to get it");
    expect(text).toContain(`saved: OpenAI key sk-proj…${OPENAI.slice(-4)}`);
    expect(text).not.toContain(OPENAI);
    expect(profile.confirmed.OPENAI_API_KEY).toBe("2026-10-23");
  });
});

describe("checks", () => {
  test("a key OpenAI refuses can be replaced at once", async () => {
    const space = await workspace();
    const conversation = await wizard(
      space,
      staging({ ios: "skip", android: "skip" }),
      [
        ["OpenAI API key (the API's own)", OTHER_OPENAI],
        ["Use it anyway?", ""],
        ["OpenAI API key (the API's own)", OPENAI],
        ["OpenAI key for worker jobs", ""],
        ["Turso Platform API token", TURSO],
        ["Google OAuth web client id", WEB],
        ["Firebase service account key", join(space.downloads, "fcm.json")],
        ["Sentry DSN for the app", "n"],
        ["Set it up now?", ""],
      ],
      {},
      [OTHER_OPENAI],
    );
    expect(conversation.text()).toContain("OpenAI does not accept this key");
    expect(conversation.vault.get("OPENAI_API_KEY", ["api"])).toBe(OPENAI);
  });

  test("production refuses the API's own key for worker jobs (C118)", () => {
    const worker = CATALOG.find(
      (credential) => credential.key === "WORKER_LLM_API_KEY",
    );
    const context = {
      profile: { ...freshProfile("production") },
      repo: "/",
      http: fakeHttp({}).http,
      saved: () => OPENAI,
    };
    expect(worker?.problem(OPENAI, context)).toContain(
      "separate restricted key",
    );
    expect(worker?.problem(OTHER_OPENAI, context)).toBeUndefined();
  });

  test("a value kept for a feature that is now off is offered for removal", async () => {
    const space = await workspace();
    await wizard(space, staging(), firstRun(space));
    openVault(space.secretsDir).set("EMAIL_API_KEY", "re_abcdefghijklmnop", [
      "api",
    ]);
    const run = await wizard(space, staging(), [
      ...Array.from({ length: 8 }, () => enter("Is this still the right one?")),
      [
        "Resend API key (invite emails) is saved, but nothing you chose uses it",
        "",
      ],
    ]);
    expect(run.vault.get("EMAIL_API_KEY", ["api"])).toBe("");
  });
});

describe("the catalogue", () => {
  const everything: Profile = {
    ...freshProfile("production"),
    ios: "paid",
    android: "both",
    features: { email: true, storeBilling: true, iosPush: true },
    storeSlots: 2,
  };

  test("every credential says how to get it, for every choice that needs it", () => {
    for (const profile of [
      freshProfile("staging"),
      freshProfile("production"),
      everything,
    ])
      for (const credential of CATALOG)
        if (credential.need(profile) !== "unused") {
          expect(credential.guide(profile).length).toBeGreaterThan(0);
          expect(credential.why.length).toBeGreaterThan(20);
        }
  });

  test("every value the apps read is one their Env schema or the app build declares", () => {
    const manifest = (section: keyof typeof SECRETS_MANIFEST) =>
      new Set(SECRETS_MANIFEST[section].map((row) => row.key));
    const declared = new Set(
      read(".env.example")
        .split("\n")
        .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1] ?? ""),
    );
    for (const credential of CATALOG)
      for (const place of credential.places) {
        if (place === "api")
          expect(manifest("@server/api").has(credential.key)).toBe(true);
        if (place === "relay")
          expect(
            manifest("@server/notification-relay").has(credential.key),
          ).toBe(true);
        if (place === "app") expect(declared.has(credential.key)).toBe(true);
      }
  });

  test("a secret is described without its value", () => {
    for (const credential of CATALOG.filter((c) => c.input === "secret")) {
      const sample =
        credential.key === "EMAIL_API_KEY" ? "re_0123456789abcdefgh" : OPENAI;
      expect(credential.describe(sample)).not.toContain(sample);
    }
  });
});

test("a file the wizard copies stays readable at the path it keeps", async () => {
  const space = await workspace();
  await wizard(space, staging(), firstRun(space));
  const kept = openVault(space.secretsDir).get(
    "TELEPHONE_GOOGLE_SERVICES_JSON",
    ["app"],
  );
  expect(existsSync(kept)).toBe(true);
  expect(JSON.parse(readFileSync(kept, "utf8")).project_info.project_id).toBe(
    "owner-project",
  );
});
