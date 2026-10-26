import { describe, expect, test } from "bun:test";
import { createRunner } from "../../scripts/deploy/backend/exec";
import { STAGING } from "../../scripts/deploy/backend/names";
import {
  readSecretFile,
  secretPath,
  writeSecretEntries,
} from "../../scripts/deploy/backend/secrets";
import {
  storeDatabaseCredentials,
  type Deps,
} from "../../scripts/deploy/backend/steps";
import { planSteps } from "../../scripts/deploy/backend/targets";
import { movedScope } from "../../scripts/deploy/backend/turso-scope";
import { loadProfile, saveProfile } from "../../scripts/deploy/profile";
import { retireIfMoved, savedScopes } from "../../scripts/deploy/turso-move";
import { freshProfile } from "../support/deploy-cli";
import { makeTempDir } from "../support/tmp";

// Moving an environment to another Turso organization or group (C141): nothing made for the old one is reused. The
// engine replaces a database URL and token that Turso no longer reports for the database, drops a group token recorded
// for another group, and the interactive deploy removes all of them when the owner's answers change.

const OLD = "libsql://telephone-computer-staging-control-old-org.turso.io";
const NEW = "libsql://telephone-computer-staging-control-new-org.turso.io";
const DATABASE = STAGING.databases.control;
const KEYS = { url: "CONTROL_DB_URL", token: "CONTROL_DB_AUTH_TOKEN" };

/** Dependencies over a secrets directory, with `turso db show --url` printing `url` and each token minted numbered. */
function engine(secretsDir: string, url: string, org = "new-org") {
  const ran: string[] = [];
  let minted = 0;
  const x = createRunner({
    env: STAGING,
    dryRun: false,
    repo: "/repo",
    spawn: (command) => {
      const line = command.argv.join(" ");
      ran.push(line);
      const stdout = line.startsWith("turso db show")
        ? `${url}\n`
        : line.startsWith("turso db tokens create")
          ? `token-${++minted}-of-the-database\n`
          : "";
      return Promise.resolve({ exitCode: 0, stdout, stderr: "" });
    },
    print: () => undefined,
    secrets: () => [],
  });
  const deps: Deps = {
    x,
    settings: {
      env: STAGING,
      repo: "/repo",
      secretsDir,
      ownerSecretsDir: "/repo/.secrets",
      envFile: "/repo/.env",
      org: "fly-org",
      rev: "HEAD",
      tursoOrg: org,
    },
    http: () => Promise.reject(new Error("no request")),
  };
  return { deps, ran };
}

describe("database credentials", () => {
  test("are made once, and kept while Turso reports the same URL for the database", async () => {
    const dir = await makeTempDir("deploy-turso-credentials-");
    const { deps, ran } = engine(dir, OLD);
    await storeDatabaseCredentials(deps, DATABASE, "api", KEYS);
    expect(readSecretFile(secretPath(dir, "api"))).toEqual({
      CONTROL_DB_URL: OLD,
      CONTROL_DB_AUTH_TOKEN: "token-1-of-the-database",
    });
    ran.length = 0;
    await storeDatabaseCredentials(deps, DATABASE, "api", KEYS);
    expect(ran).toEqual([`turso db show ${DATABASE} --url`]);
    expect(readSecretFile(secretPath(dir, "api")).CONTROL_DB_AUTH_TOKEN).toBe(
      "token-1-of-the-database",
    );
  });

  test("saved for another organization or group are replaced, URL and token, and other keys are kept", async () => {
    const dir = await makeTempDir("deploy-turso-credentials-");
    writeSecretEntries(secretPath(dir, "api"), {
      AUTH_SECRET: "kept-secret-value",
      CONTROL_DB_URL: OLD,
      CONTROL_DB_AUTH_TOKEN: "token-of-the-old-group",
    });
    const { deps, ran } = engine(dir, NEW);
    await storeDatabaseCredentials(deps, DATABASE, "api", KEYS);
    expect(readSecretFile(secretPath(dir, "api"))).toEqual({
      AUTH_SECRET: "kept-secret-value",
      CONTROL_DB_URL: NEW,
      CONTROL_DB_AUTH_TOKEN: "token-1-of-the-database",
    });
    expect(ran).toEqual([
      `turso db show ${DATABASE} --url`,
      `turso db tokens create ${DATABASE}`,
    ]);
  });

  test("a saved URL without a token gets a token, not a new URL", async () => {
    const dir = await makeTempDir("deploy-turso-credentials-");
    writeSecretEntries(secretPath(dir, "api"), { CONTROL_DB_URL: OLD });
    const { deps } = engine(dir, OLD);
    await storeDatabaseCredentials(deps, DATABASE, "api", KEYS);
    expect(readSecretFile(secretPath(dir, "api"))).toEqual({
      CONTROL_DB_URL: OLD,
      CONTROL_DB_AUTH_TOKEN: "token-1-of-the-database",
    });
  });
});

describe("the API's group token", () => {
  async function ownerInputs(recorded: r<Record<string, string>>, org: string) {
    const dir = await makeTempDir("deploy-turso-token-");
    const path = secretPath(dir, "api");
    writeSecretEntries(path, {
      OPENAI_API_KEY: "sk-held-by-api-env",
      WORKER_LLM_API_KEY: "sk-held-by-api-env",
      TURSO_GROUP_API_TOKEN: "token-of-the-saved-group",
      ...recorded,
    });
    const { deps } = engine(dir, NEW, org);
    const step = planSteps(STAGING, "api").find(
      (candidate) => candidate.name === "api/owner-inputs",
    );
    await step?.run(deps);
    const after = planSteps(STAGING, "api").find(
      (candidate) => candidate.name === "api/set-secrets",
    );
    return { held: readSecretFile(path), setSecrets: () => after?.run(deps) };
  }

  test("saved for another group is dropped, so the secrets step stops and asks for a new one", async () => {
    const { held, setSecrets } = await ownerInputs(
      { TURSO_ORGANIZATION: "old-org", TURSO_GROUP: "telephone-computer" },
      "new-org",
    );
    expect(held.TURSO_GROUP).toBe(STAGING.tursoGroup);
    expect(held.TURSO_ORGANIZATION).toBe("new-org");
    expect(held.TURSO_GROUP_API_TOKEN).toBeUndefined();
    await expect(setSecrets()).rejects.toThrow(/lacks .*TURSO_GROUP_API_TOKEN/);
  });

  test("saved for the same organization and group is kept, and so is one that records nothing", async () => {
    for (const recorded of [
      { TURSO_ORGANIZATION: "new-org", TURSO_GROUP: STAGING.tursoGroup },
      {},
    ]) {
      const { held } = await ownerInputs(recorded, "new-org");
      expect(held.TURSO_GROUP_API_TOKEN).toBe("token-of-the-saved-group");
    }
  });
});

describe("the interactive deploy", () => {
  const saved = {
    TURSO_ORGANIZATION: "old-org",
    TURSO_GROUP: "telephone-computer",
    TURSO_GROUP_API_TOKEN: "token-of-the-old-group",
    CONTROL_DB_URL: OLD,
    CONTROL_DB_AUTH_TOKEN: "token-of-the-old-control",
    OPENAI_API_KEY: "sk-the-owners-own-key",
  };
  const relaySaved = {
    REGISTRATION_DB_URL: "libsql://old-relay.turso.io",
    REGISTRATION_DB_AUTH_TOKEN: "token-of-the-old-relay",
    PUSH_CAPABILITY_PUBLIC_KEY: "public-key-of-the-relay",
  };

  async function savedEnvironment(withProfile: boolean) {
    const dir = await makeTempDir("deploy-turso-profile-");
    writeSecretEntries(secretPath(dir, "api"), saved);
    writeSecretEntries(secretPath(dir, "relay"), relaySaved);
    if (withProfile)
      saveProfile(dir, {
        ...freshProfile("staging"),
        tursoOrg: "old-org",
        tursoGroup: "telephone-computer",
      });
    return dir;
  }
  const answers = (tursoOrg: string, tursoGroup: string) => ({
    ...freshProfile("staging"),
    tursoOrg,
    tursoGroup,
  });

  test("names the scopes the saved answers were made for: the saved profile's and api.env's", async () => {
    const dir = await savedEnvironment(true);
    expect(savedScopes(dir, loadProfile(dir, "staging"))).toEqual([
      { org: "old-org", group: "telephone-computer" },
      { org: "old-org", group: "telephone-computer" },
    ]);
    // Without a saved profile its defaults are not an answer, so only api.env speaks.
    const bare = await savedEnvironment(false);
    expect(savedScopes(bare, loadProfile(bare, "staging"))).toEqual([
      { org: "old-org", group: "telephone-computer" },
    ]);
  });

  test.each([true, false])(
    "removes the group token and the database credentials when the group changes (profile saved: %s)",
    async (withProfile) => {
      const dir = await savedEnvironment(withProfile);
      const was = savedScopes(dir, loadProfile(dir, "staging"));
      const removed = retireIfMoved(dir, was, answers("old-org", "staging"));
      expect(removed.sort()).toEqual([
        "CONTROL_DB_AUTH_TOKEN",
        "CONTROL_DB_URL",
        "REGISTRATION_DB_AUTH_TOKEN",
        "REGISTRATION_DB_URL",
        "TURSO_GROUP_API_TOKEN",
      ]);
      expect(readSecretFile(secretPath(dir, "api"))).toEqual({
        TURSO_ORGANIZATION: "old-org",
        TURSO_GROUP: "telephone-computer",
        OPENAI_API_KEY: "sk-the-owners-own-key",
      });
      // What is not scoped to Turso stays.
      expect(readSecretFile(secretPath(dir, "relay"))).toEqual({
        PUSH_CAPABILITY_PUBLIC_KEY: "public-key-of-the-relay",
      });
    },
  );

  test("removes them when the organization changes, and keeps them when neither changes", async () => {
    const moved = await savedEnvironment(true);
    expect(
      retireIfMoved(
        moved,
        savedScopes(moved, loadProfile(moved, "staging")),
        answers("new-org", "telephone-computer"),
      ),
    ).toHaveLength(5);
    const same = await savedEnvironment(true);
    expect(
      retireIfMoved(
        same,
        savedScopes(same, loadProfile(same, "staging")),
        answers("old-org", "telephone-computer"),
      ),
    ).toEqual([]);
    expect(readSecretFile(secretPath(same, "api")).CONTROL_DB_URL).toBe(OLD);
  });

  test("a scope with a blank part says nothing about that part", () => {
    const now = { org: "new-org", group: "staging" };
    expect(movedScope({ org: "", group: "" }, now)).toBe(false);
    expect(movedScope({ org: "new-org", group: "" }, now)).toBe(false);
    expect(movedScope({ org: "", group: "other" }, now)).toBe(true);
    expect(movedScope({ org: "other", group: "staging" }, now)).toBe(true);
  });
});
