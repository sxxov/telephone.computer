import { Env as ApiEnv } from "@server/api/env";
import { MACHINE_POOL_POLICY } from "@server/api/limits";
import { loadWorkerEnv } from "@server/ingest-worker/env";
import { Env as RelayEnv } from "@server/notification-relay/env";
import { loadEnv } from "@server/common/platform/env";
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SECRETS_MANIFEST } from "../../scripts/secrets-manifest";
import type { ManifestRow } from "../../scripts/secrets-manifest/types";
import { capabilityKeys } from "../support/relay-keys";
import {
  FLY_FILES,
  dockerStages,
  flyConfig,
  root,
  serverApps,
  tomlKeys,
  type AppKeys,
} from "../support/deploy-files";

type Sections = Readonly<Record<string, readonly ManifestRow[]>>;

const manifest: Sections = SECRETS_MANIFEST;
const apps = serverApps();
const TOML_BY_SECTION: Record<string, string> = {
  "@server/api": FLY_FILES.api,
  "@server/notification-relay": FLY_FILES.relay,
};

/** Every problem between an app's Env keys and the manifest's rows for it. */
function problems(sections: r<Sections>, found: r<AppKeys[]>): string[] {
  return found.flatMap((app) => {
    const listed = (sections[app.section] ?? []).map((row) => row.key);
    return [
      ...app.keys
        .filter((key) => !listed.includes(key))
        .map((key) => `${app.section}: ${key} has no manifest row`),
      ...listed
        .filter((key) => !app.keys.includes(key))
        .map((key) => `${app.section}: ${key} is not an Env key`),
      ...listed
        .filter((key, index) => listed.indexOf(key) !== index)
        .map((key) => `${app.section}: ${key} is listed twice`),
    ];
  });
}

function rows(section: string): readonly ManifestRow[] {
  return manifest[section] ?? [];
}

function keysWhere(section: string, ...where: readonly string[]): string[] {
  return rows(section)
    .filter((row) => where.includes(row.where))
    .map((row) => row.key)
    .sort();
}

/** A row for a key no Env schema reads. */
function unknownRow(key: string): ManifestRow {
  return {
    key,
    where: "default",
    secret: false,
    source: "derived",
    purpose: "not a real key",
  };
}

/**
 * The files under `deploy/` that are not Markdown. Markdown there is documentation, and no test reads
 * documentation.
 */
function deployConfigFiles(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(
    (entry) =>
      entry.isDirectory()
        ? deployConfigFiles(`${directory}/${entry.name}`)
        : entry.name.endsWith(".md")
          ? []
          : [`${directory}/${entry.name}`],
  );
}

describe("secrets manifest", () => {
  test("has one section for each server app that owns an Env schema", () => {
    expect(apps.map((app) => app.section).sort()).toEqual([
      "@server/api",
      "@server/ingest-worker",
      "@server/notification-relay",
    ]);
    expect(Object.keys(manifest).sort()).toEqual(
      apps.map((app) => app.section).sort(),
    );
  });

  test("lists every key each Env schema reads and names no unknown key", () => {
    expect(problems(manifest, apps)).toEqual([]);
  });

  test("fails when a row is missing, unknown or repeated", () => {
    for (const app of apps) {
      for (const key of app.keys) {
        const without = {
          ...manifest,
          [app.section]: rows(app.section).filter((row) => row.key !== key),
        };
        expect(problems(without, apps)).toContain(
          `${app.section}: ${key} has no manifest row`,
        );
      }
      const added = {
        ...manifest,
        [app.section]: [unknownRow("NOT_A_REAL_KEY"), ...rows(app.section)],
      };
      expect(problems(added, apps)).toEqual([
        `${app.section}: NOT_A_REAL_KEY is not an Env key`,
      ]);
    }
    const first = rows("@server/api")[0];
    expect(first).toBeDefined();
    const repeated = {
      ...manifest,
      "@server/api": [unknownRow(first?.key ?? ""), ...rows("@server/api")],
    };
    expect(problems(repeated, apps)).toEqual([
      `@server/api: ${first?.key} is listed twice`,
    ]);
  });

  // The place, the secret flag and the source of each row are types (`ManifestRow`), which the typecheck enforces.
  test("gives every row a purpose", () => {
    for (const app of apps) {
      for (const row of rows(app.section)) {
        const name = `${app.section} ${row.key}`;
        expect([name, row.purpose.length >= 10]).toEqual([name, true]);
      }
    }
  });

  test("keeps each toml key non-secret and each secret out of the tracked files", () => {
    for (const [section, path] of Object.entries(TOML_BY_SECTION)) {
      expect(tomlKeys(flyConfig(path))).toEqual(keysWhere(section, "toml"));
    }
    for (const app of apps) {
      for (const row of rows(app.section)) {
        if (row.where === "toml" || row.where === "default")
          expect([row.key, row.secret]).toEqual([row.key, false]);
        if (row.secret)
          expect([
            row.key,
            ["fly-secret", "fly-secret-optional", "machine-manager"].includes(
              row.where,
            ),
          ]).toEqual([row.key, true]);
      }
    }
    // The ingest worker has no Fly config of its own to hold values.
    expect(keysWhere("@server/ingest-worker", "toml")).toEqual([]);
  });

  test("records no value: no key, token or private key appears in the manifest or in the deploy configs", () => {
    const shapes = [
      /\bsk-[A-Za-z0-9_-]{16,}/,
      /\beyJ[A-Za-z0-9_-]{20,}\./,
      /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
      /\bFlyV1 [A-Za-z0-9+/=_,-]{20,}/,
      /\bAKIA[0-9A-Z]{16}\b/,
    ];
    const texts = [
      ...Object.values(manifest).flatMap((list) =>
        list.map((row): [string, string] => [row.key, row.purpose]),
      ),
      ...deployConfigFiles("deploy").map((path): [string, string] => [
        path,
        readFileSync(join(root, path), "utf8"),
      ]),
    ];
    expect(texts.length).toBeGreaterThan(0);
    for (const [name, text] of texts)
      for (const shape of shapes)
        expect([name, shape.test(text)]).toEqual([name, false]);
  });
});

// Obviously fake values of the shape each required key takes, so the production profile below can
// run through the real schemas. Nothing here is a credential.
const keys = capabilityKeys();
const workerApp = flyConfig(FLY_FILES.workers).app;
const PLACEHOLDERS: Record<string, Record<string, string>> = {
  "@server/api": {
    CONTROL_DB_URL: "libsql://control-placeholder.turso.io",
    CONTROL_DB_AUTH_TOKEN: "placeholder-control-token",
    AUTH_SECRET: "placeholder-auth-secret-of-at-least-32-chars",
    OPENAI_API_KEY: "placeholder-openai-key",
    TURSO_ORGANIZATION: "placeholder-org",
    TURSO_GROUP: "placeholder-group",
    TURSO_GROUP_API_TOKEN: "placeholder-group-token",
    FLY_API_TOKEN: "placeholder-fly-token",
    FLY_WORKER_APP: workerApp,
    WORKER_IMAGE: `registry.fly.io/${workerApp}@sha256:${"0".repeat(64)}`,
    JOB_CAPABILITY_SECRET: "placeholder-capability-secret-of-32-chars",
    WORKER_LLM_API_KEY: "placeholder-worker-llm-key",
    PUSH_CAPABILITY_SIGNING_KEY: keys.signingKey,
  },
  "@server/notification-relay": {
    REGISTRATION_DB_URL: "libsql://relay-placeholder.turso.io",
    REGISTRATION_DB_AUTH_TOKEN: "placeholder-relay-token",
    PUSH_CAPABILITY_PUBLIC_KEY: keys.publicKey,
  },
};

function productionEnv(section: string): Record<string, string> {
  const path = TOML_BY_SECTION[section];
  expect(path).toBeDefined();
  return {
    ...flyConfig(path ?? "").env,
    ...PLACEHOLDERS[section],
  };
}

describe("production profile", () => {
  test("has a placeholder for exactly the required Fly secrets", () => {
    for (const [section, values] of Object.entries(PLACEHOLDERS))
      expect(Object.keys(values).sort()).toEqual(
        keysWhere(section, "fly-secret"),
      );
  });

  test("the API's Fly config and required secrets satisfy its Env schema", () => {
    const env = loadEnv(ApiEnv, productionEnv("@server/api"));
    expect(env.WORKER_MACHINES).toBe("fly");
    expect(env.TENANT_DB_PROVIDER).toBe("turso");
    // Every key of the schema is either set or left to its default or to the optional features.
    const optional = keysWhere("@server/api", "fly-secret-optional");
    // The sign-in providers (C126), the store billing settings (C129), the invite emails' provider (C137) and
    // the staging plan bypass's list (C150), each off until the owner supplies it.
    expect(optional).toEqual([
      "APPLE_CLIENT_IDS",
      "APP_STORE_API_ISSUER_ID",
      "APP_STORE_API_KEY",
      "APP_STORE_API_KEY_ID",
      "APP_STORE_BUNDLE_ID",
      "EMAIL_API_KEY",
      "EMAIL_FROM",
      "EMAIL_REPLY_TO",
      "GOOGLE_CLIENT_IDS",
      "PLAY_PACKAGE_NAME",
      "PLAY_PUBSUB_AUDIENCE",
      "PLAY_PUBSUB_SERVICE_ACCOUNT",
      "PLAY_SERVICE_ACCOUNT",
      "STAGING_PLAN_BYPASS_PHONES",
      "STORE_PRODUCTS",
    ]);
  });

  test("the relay's Fly config and required secrets satisfy its Env schema, leaving push platforms off", () => {
    const env = loadEnv(RelayEnv, productionEnv("@server/notification-relay"));
    expect(env.PUBLIC_ORIGIN).toBe(
      flyConfig(FLY_FILES.relay).env?.PUBLIC_ORIGIN as string,
    );
    expect("APNS_TEAM_ID" in env).toBe(false);
    expect("FCM_SERVICE_ACCOUNT" in env).toBe(false);
  });

  test("a worker machine's environment, set by the machine manager and the image, satisfies the worker's schema", () => {
    const stage = dockerStages().get("ingest-worker") ?? "";
    expect(stage).toContain("SCRATCH_DIR=/scratch");
    expect(stage).toContain(`EXPOSE ${MACHINE_POOL_POLICY.jobPort}`);
    const env = loadWorkerEnv({
      JOB_ID: "job-placeholder",
      JOB_CAPABILITY: "machine.1767225600000.mac",
      API_PRIVATE_URL: flyConfig(FLY_FILES.api).env?.API_PRIVATE_URL,
      PORT: String(MACHINE_POOL_POLICY.jobPort),
      SCRATCH_DIR: "/scratch",
      LLM_BASE_URL: "https://api.openai.com/v1/",
      LLM_API_KEY: "placeholder-worker-llm-key",
    });
    expect(env.PORT).toBe(MACHINE_POOL_POLICY.jobPort);
    expect(
      keysWhere("@server/ingest-worker", "machine-manager", "image"),
    ).toEqual(
      [
        "JOB_ID",
        "JOB_CAPABILITY",
        "API_PRIVATE_URL",
        "PORT",
        "SCRATCH_DIR",
        "LLM_BASE_URL",
        "LLM_API_KEY",
      ].sort(),
    );
  });

  test("the files it reads exist", () => {
    for (const path of Object.values(FLY_FILES))
      expect(
        existsSync(join(root, path)) && statSync(join(root, path)).isFile(),
      ).toBe(true);
  });
});
