import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createRunner } from "../../scripts/deploy/backend/exec";
import { STAGING } from "../../scripts/deploy/backend/names";
import {
  buildWorkerImage,
  pinWorkerImage,
} from "../../scripts/deploy/backend/registry";
import { secretPath } from "../../scripts/deploy/backend/secrets";
import type { Deps } from "../../scripts/deploy/backend/steps";
import {
  REGISTRY_ORIGIN,
  startFlyRegistry,
  type RegistryMode,
} from "../support/fly-registry-fake";
import { makeTempDir } from "../support/tmp";

// The worker image's digest comes from Fly's registry over HTTP, authorized with the owner's Fly token from
// `fly auth token`. The registry here is a local server; the token is synthetic.

const APP = STAGING.apps.workers;
const TAG = "w-0123456789ab";
const DIGEST = `sha256:${"ab".repeat(32)}`;
const TOKEN = "FlyV1 fm2_owner-synthetic-token-value";

const registries: { stop: () => void }[] = [];
afterEach(() => {
  for (const registry of registries.splice(0)) registry.stop();
});

type Options = {
  mode: RegistryMode;
  digest?: string;
  realm?: string;
  authorizedStatus?: number;
  tokenOutput?: string;
  published?: boolean;
  lag?: number;
};

/** A registry, and the dependencies of a real run whose `fly auth token` prints `tokenOutput` and whose HTTP goes only to it. */
async function setup(options: r<Options>) {
  const registry = startFlyRegistry({
    app: APP,
    tag: TAG,
    digest: options.digest ?? DIGEST,
    token: TOKEN,
    mode: options.mode,
    ...(options.realm === undefined ? {} : { realm: options.realm }),
    ...(options.authorizedStatus === undefined
      ? {}
      : { authorizedStatus: options.authorizedStatus }),
    ...(options.published === undefined
      ? {}
      : { published: options.published }),
    ...(options.lag === undefined ? {} : { lag: options.lag }),
  });
  registries.push(registry);
  const root = await makeTempDir("worker-image-digest-");
  const urls: string[] = [];
  const spawned: string[] = [];
  const sleeps: number[] = [];
  const lines: string[] = [];
  const settings = {
    env: STAGING,
    repo: root,
    secretsDir: join(root, ".secrets/staging"),
    ownerSecretsDir: join(root, ".secrets"),
    envFile: join(root, ".env"),
    org: "test-org",
    rev: "HEAD",
    tursoOrg: undefined,
  };
  const deps: Deps = {
    x: createRunner({
      env: STAGING,
      dryRun: false,
      repo: root,
      spawn: (command) => {
        spawned.push(command.argv.join(" "));
        return Promise.resolve({
          exitCode: 0,
          stdout: options.tokenOutput ?? `${TOKEN}\n`,
          stderr: "",
        });
      },
      print: (line) => lines.push(line),
      secrets: () => [],
    }),
    settings,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    http: (url, init) => {
      urls.push(url);
      // Nothing but the registry is reachable: a request to another host is a bug in the script, and fails here.
      if (!url.startsWith(REGISTRY_ORIGIN))
        return Promise.reject(
          new Error(`unexpected host: ${new URL(url).host}`),
        );
      return fetch(
        url.replace(REGISTRY_ORIGIN, registry.origin),
        init as Parameters<typeof fetch>[1],
      );
    },
  };
  return {
    registry,
    deps,
    urls,
    spawned,
    sleeps,
    lines,
    api: secretPath(settings.secretsDir, "api"),
  };
}

describe("the worker image digest", () => {
  test.each([
    ["basic", 2],
    ["bearer", 2],
    ["bearer-realm", 3],
  ] as const)(
    "%s: is read from the registry, authorized as it asks, and pinned in api.env",
    async (mode, requests) => {
      const run = await setup({ mode });
      await pinWorkerImage(run.deps, APP, TAG);
      const written = readFileSync(run.api, "utf8");
      expect(written).toBe(
        `WORKER_IMAGE=registry.fly.io/${APP}@${DIGEST}\nFLY_WORKER_APP=${APP}\n`,
      );
      expect(statSync(run.api).mode & 0o777).toBe(0o600);
      // Only `fly auth token` was run, and no Docker: the token is read in-process.
      expect(run.spawned).toEqual(["fly auth token"]);
      expect(run.registry.seen).toHaveLength(requests);
      const manifests = run.registry.seen.filter((seen) =>
        seen.path.startsWith("/v2/"),
      );
      expect(manifests.map((seen) => seen.method)).toEqual(["HEAD", "HEAD"]);
      // The first request asks without credentials, the second carries them; both ask for the index and list types.
      expect(manifests[0]?.authorization).toBeNull();
      expect(manifests[1]?.authorization).not.toBeNull();
      for (const seen of manifests) {
        expect(seen.accept).toContain(
          "application/vnd.oci.image.index.v1+json",
        );
        expect(seen.accept).toContain(
          "application/vnd.docker.distribution.manifest.list.v2+json",
        );
      }
      // The owner's token is never written down.
      expect(written).not.toContain("owner-synthetic");
    },
  );

  test("a rerun replaces the pinned image with the new build's digest", async () => {
    const first = await setup({ mode: "basic" });
    await pinWorkerImage(first.deps, APP, TAG);
    const second = await setup({
      mode: "basic",
      digest: `sha256:${"cd".repeat(32)}`,
    });
    // The same secrets directory: the second run's api.env is the first's.
    const deps: Deps = { ...second.deps, settings: first.deps.settings };
    await pinWorkerImage(deps, APP, TAG);
    expect(readFileSync(first.api, "utf8")).toBe(
      `WORKER_IMAGE=registry.fly.io/${APP}@sha256:${"cd".repeat(32)}\nFLY_WORKER_APP=${APP}\n`,
    );
  });

  test.each([
    "https://evil.example/token",
    "http://registry.fly.io/token",
    "https://fly.io.evil.example/token",
  ])(
    "refuses a token endpoint at %s, sending the token nowhere",
    async (realm) => {
      const run = await setup({ mode: "bearer-realm", realm });
      await expect(pinWorkerImage(run.deps, APP, TAG)).rejects.toThrow(
        /is not on fly\.io/,
      );
      expect(
        run.registry.seen.filter((seen) => seen.authorization !== null),
      ).toEqual([]);
      expect(run.urls.every((url) => url.startsWith(REGISTRY_ORIGIN))).toBe(
        true,
      );
      expect(existsSync(run.api)).toBe(false);
    },
  );

  test("a refused request fails with the status and the challenge, never the token", async () => {
    const run = await setup({ mode: "basic", authorizedStatus: 403 });
    const error = await pinWorkerImage(run.deps, APP, TAG).then(
      () => undefined,
      (reason: unknown) => reason as Error,
    );
    expect(error?.message).toBe(
      `the registry answered 403 to the manifest request for ${APP}:${TAG} (challenge: basic)`,
    );
    expect(error?.message).not.toContain("owner-synthetic");
    expect(existsSync(run.api)).toBe(false);
  });

  test("a tag that never appears is retried 5 times over about 30 s, then stops the step", async () => {
    const run = await setup({ mode: "basic" });
    await expect(pinWorkerImage(run.deps, APP, "w-unknown")).rejects.toThrow(
      `the registry still has no manifest for ${APP}:w-unknown after 5 tries over about 30 s (404)`,
    );
    // Four waits between five tries: 2, 4, 8 and 16 s, with no jitter.
    expect(run.sleeps).toHaveLength(4);
    expect(run.sleeps.map((ms) => Math.round(ms / 1000))).toEqual([
      2, 4, 8, 16,
    ]);
    expect(run.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(
      30_000,
    );
    expect(existsSync(run.api)).toBe(false);
  });

  test.each(["basic", "bearer-realm"] as const)(
    "%s: a manifest the registry serves late (404 twice, then 200) is pinned after two waits, authorizing once",
    async (mode) => {
      const run = await setup({ mode, lag: 2 });
      await pinWorkerImage(run.deps, APP, TAG);
      expect(readFileSync(run.api, "utf8")).toBe(
        `WORKER_IMAGE=registry.fly.io/${APP}@${DIGEST}\nFLY_WORKER_APP=${APP}\n`,
      );
      expect(run.sleeps.map((ms) => Math.round(ms / 1000))).toEqual([2, 4]);
      const manifests = run.registry.seen.filter((seen) =>
        seen.path.startsWith("/v2/"),
      );
      // One unauthenticated request to learn the challenge, then three authorized ones.
      expect(manifests.map((seen) => seen.authorization === null)).toEqual([
        true,
        false,
        false,
        false,
      ]);
      expect(
        run.registry.seen.filter((seen) => seen.path.startsWith("/token")),
      ).toHaveLength(mode === "bearer-realm" ? 1 : 0);
    },
  );

  test("any other status fails at once, without a wait or a second authorized request", async () => {
    for (const authorizedStatus of [403, 500]) {
      const run = await setup({ mode: "basic", authorizedStatus });
      await expect(pinWorkerImage(run.deps, APP, TAG)).rejects.toThrow(
        `the registry answered ${authorizedStatus} to the manifest request`,
      );
      expect(run.sleeps).toEqual([]);
      expect(run.registry.seen).toHaveLength(2);
    }
  });

  test("a missing or malformed digest stops the step without a retry", async () => {
    const malformed = await setup({ mode: "basic", digest: "sha256:abc" });
    await expect(pinWorkerImage(malformed.deps, APP, TAG)).rejects.toThrow(
      "sent no sha256 Docker-Content-Digest",
    );
    expect(malformed.sleeps).toEqual([]);
    expect(existsSync(malformed.api)).toBe(false);
  });

  test.each(["", "\n", `${TOKEN}\n${TOKEN}\n`])(
    "stops before any request when `fly auth token` does not print one token (%j)",
    async (tokenOutput) => {
      const run = await setup({ mode: "basic", tokenOutput });
      await expect(pinWorkerImage(run.deps, APP, TAG)).rejects.toThrow(
        "did not print one token",
      );
      expect(run.registry.seen).toEqual([]);
    },
  );
});

const CONFIG = "deploy/staging/ingest-worker.fly.toml";
const BUILD = `fly deploy --config ${CONFIG} --app ${APP} --remote-only --build-only --push --image-label ${TAG}`;

describe("the worker image build", () => {
  test("builds when the registry has no such tag, and a 404 is how it knows", async () => {
    const run = await setup({ mode: "basic", published: false });
    run.deps.x.setCheckout(run.deps.settings.repo, "0123456789abcdef");
    await buildWorkerImage(run.deps, APP, CONFIG, TAG);
    expect(run.spawned).toEqual(["fly auth token", BUILD]);
    // One lookup (the challenge, then the authorized request), and no wait.
    expect(run.registry.seen).toHaveLength(2);
    expect(run.sleeps).toEqual([]);
  });

  test("skips the build, and says why, when the tag is already in the registry", async () => {
    const run = await setup({ mode: "bearer-realm" });
    await buildWorkerImage(run.deps, APP, CONFIG, TAG);
    expect(run.spawned).toEqual(["fly auth token"]);
    expect(run.lines.join("\n")).toContain(
      `${APP}:${TAG} is already in the registry (${DIGEST}); the build is skipped`,
    );
  });

  test("a registry error on the lookup stops before any build", async () => {
    const run = await setup({ mode: "basic", authorizedStatus: 500 });
    await expect(buildWorkerImage(run.deps, APP, CONFIG, TAG)).rejects.toThrow(
      "the registry answered 500",
    );
    expect(run.spawned).toEqual(["fly auth token"]);
  });

  test("stops before any request when `fly auth token` does not print one token", async () => {
    const run = await setup({ mode: "basic", tokenOutput: "" });
    await expect(buildWorkerImage(run.deps, APP, CONFIG, TAG)).rejects.toThrow(
      "did not print one token",
    );
    expect(run.registry.seen).toEqual([]);
    expect(run.spawned).toEqual(["fly auth token"]);
  });
});
