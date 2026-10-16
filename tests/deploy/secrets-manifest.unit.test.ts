import { Env as ApiEnv } from "@server/api/env";
import { MACHINE_POOL_POLICY } from "@server/api/limits";
import { loadWorkerEnv } from "@server/ingest-worker/env";
import { Env as RelayEnv } from "@server/notification-relay/env";
import { loadEnv } from "@server/common/platform/env";
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { capabilityKeys } from "../support/relay-keys";
import {
  FLY_FILES,
  SOURCES,
  WHERE_SET,
  dockerStages,
  flyConfig,
  parseManifest,
  read,
  root,
  serverApps,
  tomlKeys,
  type AppKeys,
  type ManifestRow,
} from "../support/deploy-files";

const manifestText = read("deploy/secrets.md");
const apps = serverApps();
const TOML_BY_SECTION: Record<string, string> = {
  "@server/api": FLY_FILES.api,
  "@server/notification-relay": FLY_FILES.relay,
};

/** Every problem between an app's Env keys and the manifest's rows for it. */
function problems(text: string, found: r<AppKeys[]>): string[] {
  const sections = parseManifest(text);
  return found.flatMap((app) => {
    const listed = (sections.get(app.section) ?? []).map((row) => row.key);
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

function rows(section: string): ManifestRow[] {
  return parseManifest(manifestText).get(section) ?? [];
}

function keysWhere(section: string, ...where: readonly string[]): string[] {
  return rows(section)
    .filter((row) => where.includes(row.where))
    .map((row) => row.key)
    .sort();
}

function deployFiles(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(
    (entry) =>
      entry.isDirectory()
        ? deployFiles(`${directory}/${entry.name}`)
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
    expect([...parseManifest(manifestText).keys()].sort()).toEqual(
      apps.map((app) => app.section).sort(),
    );
  });

  test("lists every key each Env schema reads and names no unknown key", () => {
    expect(problems(manifestText, apps)).toEqual([]);
  });

  test("fails when a row is missing, unknown or repeated", () => {
    for (const app of apps) {
      for (const key of app.keys) {
        const without = manifestText
          .split("\n")
          .filter((line) => !line.startsWith(`| \`${key}\` |`))
          .join("\n");
        expect(problems(without, apps)).toContain(
          `${app.section}: ${key} has no manifest row`,
        );
      }
      const added = manifestText.replace(
        `## ${app.section}\n`,
        `## ${app.section}\n\n| \`NOT_A_REAL_KEY\` | default | no | derived | x |\n`,
      );
      expect(problems(added, apps)).toEqual([
        `${app.section}: NOT_A_REAL_KEY is not an Env key`,
      ]);
    }
    const first = rows("@server/api")[0];
    expect(first).toBeDefined();
    const repeated = manifestText.replace(
      `## @server/api\n`,
      `## @server/api\n\n| \`${first?.key}\` | default | no | derived | x |\n`,
    );
    expect(problems(repeated, apps)).toEqual([
      `@server/api: ${first?.key} is listed twice`,
    ]);
  });

  test("gives every row a known place, a secret flag, a known source and a purpose", () => {
    for (const app of apps) {
      for (const row of rows(app.section)) {
        const name = `${app.section} ${row.key}`;
        expect([name, WHERE_SET.includes(row.where as never)]).toEqual([
          name,
          true,
        ]);
        expect([name, ["yes", "no"].includes(row.secret)]).toEqual([
          name,
          true,
        ]);
        expect([name, SOURCES.includes(row.source as never)]).toEqual([
          name,
          true,
        ]);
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
          expect([row.key, row.secret]).toEqual([row.key, "no"]);
        if (row.secret === "yes")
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

  test("records no value: no key, token or private key appears in deploy/", () => {
    const shapes = [
      /\bsk-[A-Za-z0-9_-]{16,}/,
      /\beyJ[A-Za-z0-9_-]{20,}\./,
      /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
      /\bFlyV1 [A-Za-z0-9+/=_,-]{20,}/,
      /\bAKIA[0-9A-Z]{16}\b/,
    ];
    for (const path of deployFiles("deploy")) {
      const text = readFileSync(join(root, path), "utf8");
      for (const shape of shapes)
        expect([path, shape.test(text)]).toEqual([path, false]);
    }
  });

  test("describes the worker app and the pinned image as the Fly config names them", () => {
    const worker = flyConfig(FLY_FILES.workers).app;
    const api = new Map(rows("@server/api").map((row) => [row.key, row]));
    expect(api.get("FLY_WORKER_APP")?.purpose).toContain(`\`${worker}\``);
    expect(api.get("WORKER_IMAGE")?.purpose).toContain(
      `registry.fly.io/${worker}@sha256:`,
    );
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
    // The sign-in providers (C126) and the store billing settings (C129), each off until the owner supplies it.
    expect(optional).toEqual([
      "APPLE_CLIENT_IDS",
      "APP_STORE_API_ISSUER_ID",
      "APP_STORE_API_KEY",
      "APP_STORE_API_KEY_ID",
      "APP_STORE_BUNDLE_ID",
      "APP_STORE_PRODUCT_IDS",
      "GOOGLE_CLIENT_IDS",
      "PLAY_PACKAGE_NAME",
      "PLAY_PRODUCT_IDS",
      "PLAY_PUBSUB_AUDIENCE",
      "PLAY_PUBSUB_SERVICE_ACCOUNT",
      "PLAY_SERVICE_ACCOUNT",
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
