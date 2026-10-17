import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  STAGING_FILES,
  writeStagingConfigs,
} from "../../scripts/deploy-staging/configs";
import {
  STAGING_APPS,
  STAGING_REGION,
  stagingName,
  stagingOrigin,
  type StagingTarget,
} from "../../scripts/deploy-staging/names";
import {
  FLY_FILES,
  flyConfig,
  read,
  root,
  tomlKeys,
} from "../support/deploy-files";
import { makeTempDir } from "../support/tmp";

const targets = Object.keys(FLY_FILES) as StagingTarget[];
const PRODUCTION_FILES = FLY_FILES;

/** Every leaf of a parsed TOML as `path -> JSON`, so two configs compare key by key. */
function flatten(value: unknown, path = ""): Map<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return new Map([[path, JSON.stringify(value)]]);
  return new Map(
    Object.entries(value).flatMap(([key, child]) => [
      ...flatten(child, path === "" ? key : `${path}.${key}`),
    ]),
  );
}

const parsed = (text: string) => flatten(Bun.TOML.parse(text));

/** The keys whose value may differ from production, and what the staging value must be. */
const NAME = /telephone-computer-(api|relay|workers)\b/g;
const named = (value: string) =>
  value.replace(NAME, "telephone-computer-staging-$1");
const ALLOWED = new Map<string, (production: string) => string>([
  ["app", named],
  ["env.AUTH_BASE_URL", named],
  ["env.API_PRIVATE_URL", named],
  ["env.NOTIFICATION_RELAY_URL", named],
  ["env.PUBLIC_ORIGIN", named],
  ["env.SENTRY_ENVIRONMENT", () => '"staging"'],
]);

/** What differs between a production file and a staging file beyond the allowed names, URLs, origins and environment. */
function unexpectedDifferences(production: string, staging: string): string[] {
  const before = parsed(production);
  const after = parsed(staging);
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((key) => {
    const expected = ALLOWED.get(key);
    // An allowed key must carry the staging value, so a file still naming production is a drift too.
    if (expected !== undefined)
      return expected(before.get(key) ?? "") !== after.get(key);
    return before.get(key) !== after.get(key);
  });
}

describe("staging Fly configs", () => {
  test("the committed files are exactly what the generator makes from the production files", async () => {
    // Regenerate in a scratch copy of the production files, so the committed ones are only compared.
    const scratch = await makeTempDir("staging-configs-");
    for (const target of targets) {
      mkdirSync(dirname(join(scratch, PRODUCTION_FILES[target])), {
        recursive: true,
      });
      mkdirSync(dirname(join(scratch, STAGING_FILES[target])), {
        recursive: true,
      });
      copyFileSync(
        join(root, PRODUCTION_FILES[target]),
        join(scratch, PRODUCTION_FILES[target]),
      );
    }
    expect(writeStagingConfigs(scratch).sort()).toEqual(
      targets.map((target) => STAGING_FILES[target]).sort(),
    );
    for (const target of targets) {
      const generated = await Bun.file(
        join(scratch, STAGING_FILES[target]),
      ).text();
      expect(read(STAGING_FILES[target])).toBe(generated);
      expect(generated).toContain("scripts/deploy-staging.ts --write-configs");
    }
  });

  test.each(targets)(
    "%s: differs from production only in names, internal URLs, public origins and the Sentry environment",
    (target) => {
      const production = read(PRODUCTION_FILES[target]);
      const staging = read(STAGING_FILES[target]);
      expect(unexpectedDifferences(production, staging)).toEqual([]);
      // The app name always differs, so the comparison is not vacuous.
      expect([...parsed(production)]).not.toEqual([...parsed(staging)]);
    },
  );

  test("a drift in any other value, key or origin is reported", () => {
    const production = read(PRODUCTION_FILES.api);
    const staging = read(STAGING_FILES.api);
    expect(
      unexpectedDifferences(
        production,
        staging.replace("soft_limit = 50", "soft_limit = 51"),
      ),
    ).toEqual(["http_service.concurrency.soft_limit"]);
    expect(
      unexpectedDifferences(
        production,
        staging.replace(
          'MIN_APP_VERSION = "1.0.0"',
          'MIN_APP_VERSION = "2.0.0"',
        ),
      ),
    ).toEqual(["env.MIN_APP_VERSION"]);
    expect(
      unexpectedDifferences(
        production,
        staging.replace("staging-relay.internal", "relay.internal"),
      ),
    ).toEqual(["env.NOTIFICATION_RELAY_URL"]);
    expect(
      unexpectedDifferences(production, `${staging}\n[extra]\n  key = "x"\n`),
    ).toEqual(["extra.key"]);
  });

  test("name the staging apps, keep the production region, and mention no production app", () => {
    for (const target of targets) {
      const config = flyConfig(STAGING_FILES[target]);
      expect(config.app).toBe(STAGING_APPS[target]);
      expect(stagingName(config.app)).toBe(config.app);
      expect(config.primary_region).toBe(STAGING_REGION);
      expect(read(STAGING_FILES[target])).not.toMatch(
        /telephone-computer-(api|relay|workers)\b/,
      );
    }
  });

  test("point the apps at each other and at their own public origins", () => {
    const api = flyConfig(STAGING_FILES.api);
    const relay = flyConfig(STAGING_FILES.relay);
    expect(api.env?.AUTH_BASE_URL).toBe(stagingOrigin(STAGING_APPS.api));
    expect(relay.env?.PUBLIC_ORIGIN).toBe(stagingOrigin(STAGING_APPS.relay));
    expect(api.env?.API_PRIVATE_URL).toBe(
      `http://${STAGING_APPS.api}.internal:${api.env?.PRIVATE_PORT}`,
    );
    expect(api.env?.NOTIFICATION_RELAY_URL).toBe(
      `http://${STAGING_APPS.relay}.internal:${relay.env?.PORT}`,
    );
    expect(api.env?.SENTRY_ENVIRONMENT).toBe("staging");
    expect(tomlKeys(api)).toEqual(tomlKeys(flyConfig(PRODUCTION_FILES.api)));
  });

  test("the worker file still warns against a deploy without --build-only", () => {
    expect(read(STAGING_FILES.workers)).toContain("--build-only");
    expect(flyConfig(STAGING_FILES.workers).http_service).toBeUndefined();
  });
});
