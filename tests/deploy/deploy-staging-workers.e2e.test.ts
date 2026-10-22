import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseEnvFile } from "../../scripts/owner-run/stack-env";
import type { Spawn } from "../../scripts/deploy/backend/exec";
import { STAGING } from "../../scripts/deploy/backend/names";
import { runDeploy } from "../../scripts/deploy/backend/run";
import type { Settings } from "../../scripts/deploy/backend/steps";
import {
  REGISTRY_ORIGIN,
  startFlyRegistry,
} from "../support/fly-registry-fake";
import { extractCheckout } from "../support/deploy-files";
import { makeTempDir } from "../support/tmp";

// `--only workers` end to end: the script's own steps run for real, `fly` is answered by a fake account, and the worker
// image's digest is read over HTTP from a local stand-in for registry.fly.io. The owner's Fly token is synthetic.

const WORKERS = STAGING.apps.workers;
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const TAG = "w-0123456789ab";
const DIGEST = `sha256:${"ab".repeat(32)}`;
const OWNER_TOKEN = "FlyV1 fm2_owner-synthetic-access-token";

const registry = startFlyRegistry({
  app: WORKERS,
  tag: TAG,
  digest: DIGEST,
  token: OWNER_TOKEN,
  mode: "bearer-realm",
  // The tag is not in the registry until the build pushes it, and then the registry serves it two requests late.
  published: false,
});
const sleeps: number[] = [];
afterAll(() => registry.stop());

type Account = { apps: string[]; recorded: string[]; deployTokens: number };

function fakeAccount() {
  const account: Account = {
    apps: ["telephone-computer", "fly-builder-snowy-123"],
    recorded: [],
    deployTokens: 0,
  };
  const spawn: Spawn = (command) => {
    const line = command.argv.join(" ");
    account.recorded.push(line);
    let stdout = "";
    if (line.startsWith("fly apps list"))
      stdout = JSON.stringify(account.apps.map((Name) => ({ Name })));
    else if (line.startsWith("fly apps create"))
      account.apps.push(command.argv[3] ?? "");
    else if (line.startsWith("git rev-parse")) stdout = `${COMMIT}\n`;
    else if (line.startsWith("tar -xf")) extractCheckout(command.argv);
    else if (line.startsWith("fly auth token")) stdout = `${OWNER_TOKEN}\n`;
    else if (line.includes("--build-only")) registry.publish(2);
    else if (line.startsWith("fly tokens create deploy"))
      stdout = `FlyV1 fm2_deploy-synthetic-${++account.deployTokens}\n`;
    return Promise.resolve({ exitCode: 0, stdout, stderr: "" });
  };
  return { account, spawn };
}

async function deployWorkers(
  settings: r<Settings>,
  spawn: Spawn,
): Promise<{ code: number; output: string }> {
  const lines: string[] = [];
  const code = await runDeploy({
    args: { dryRun: false, only: "workers", settings },
    spawn,
    http: (url, init) => {
      if (!url.startsWith(REGISTRY_ORIGIN))
        return Promise.reject(new Error(`unexpected host: ${url}`));
      return fetch(
        url.replace(REGISTRY_ORIGIN, registry.origin),
        init as Parameters<typeof fetch>[1],
      );
    },
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    print: (line) => lines.push(line),
  });
  return { code, output: lines.join("\n") };
}

/** Every file under `directory`, as text. */
function filesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesUnder(join(directory, entry.name))
      : [join(directory, entry.name)],
  );
}

describe("deploying the worker image to staging", () => {
  test("builds without a machine, waits for the pushed manifest, pins its digest, and never stores the owner's token", async () => {
    const root = await makeTempDir("deploy-staging-workers-");
    mkdirSync(join(root, ".secrets"), { recursive: true });
    writeFileSync(join(root, ".env"), "OPENAI_API_KEY=unused\n");
    const settings: Settings = {
      env: STAGING,
      repo: root,
      secretsDir: join(root, ".secrets/staging"),
      ownerSecretsDir: join(root, ".secrets"),
      envFile: join(root, ".env"),
      org: "test-org",
      rev: "HEAD",
      tursoOrg: undefined,
    };
    const { account, spawn } = fakeAccount();

    const first = await deployWorkers(settings, spawn);
    expect(first.output).not.toContain("stopped:");
    expect(first.code).toBe(0);
    // Only fly and git ran: no Docker, and no machine was created or scaled. The build waited for the lookup of its tag
    // (a 404), and pinning waited for the registry to serve the pushed manifest.
    expect(account.recorded).toEqual([
      "fly apps list --json",
      `fly apps create ${WORKERS} --org test-org --yes`,
      "git rev-parse --verify HEAD^{commit}",
      expect.stringMatching(/^git archive --format=tar --output /),
      expect.stringMatching(/^tar -xf /),
      "fly auth token",
      `fly deploy --config deploy/rendered/ingest-worker.fly.toml --app ${WORKERS} --remote-only --build-only --push --image-label ${TAG}`,
      "fly auth token",
      `fly tokens create deploy --app ${WORKERS} --name api-machine-manager --expiry 8760h`,
    ]);
    expect(sleeps.map((ms) => Math.round(ms / 1000))).toEqual([2, 4]);

    const api = join(settings.secretsDir, "api.env");
    expect(parseEnvFile(readFileSync(api, "utf8"))).toEqual({
      WORKER_IMAGE: `registry.fly.io/${WORKERS}@${DIGEST}`,
      FLY_WORKER_APP: WORKERS,
      FLY_API_TOKEN: "FlyV1 fm2_deploy-synthetic-1",
    });
    expect(statSync(api).mode & 0o777).toBe(0o600);
    expect(statSync(settings.secretsDir).mode & 0o777).toBe(0o700);

    // The registry saw the tag's manifest asked for with the index types, and the owner's token only as credentials:
    // the existence lookup (404), then the pin's lookup (404, 404, 200), authorizing once each.
    const manifests = registry.seen.filter((seen) =>
      seen.path.startsWith(`/v2/${WORKERS}/manifests/${TAG}`),
    );
    expect(manifests.map((seen) => seen.method)).toEqual(Array(6).fill("HEAD"));
    expect(manifests[1]?.accept).toContain(
      "application/vnd.oci.image.index.v1+json",
    );

    // The owner's token is in no output and no file the script wrote.
    expect(first.output).not.toContain("owner-synthetic");
    for (const file of filesUnder(root))
      expect(readFileSync(file, "utf8")).not.toContain("owner-synthetic");

    // A second run finds the tag in the registry, so it skips the remote build and only pins: no second app, no second
    // deploy token, no wait, and the file is as it was.
    const before = readFileSync(api, "utf8");
    account.recorded.length = 0;
    sleeps.length = 0;
    const second = await deployWorkers(settings, spawn);
    expect(second.code).toBe(0);
    expect(second.output).toContain(
      `${WORKERS}:${TAG} is already in the registry (${DIGEST}); the build is skipped`,
    );
    expect(account.recorded.join("\n")).not.toContain("apps create");
    expect(account.recorded.join("\n")).not.toContain("--build-only");
    expect(account.recorded.join("\n")).not.toContain("tokens create");
    expect(account.deployTokens).toBe(1);
    expect(sleeps).toEqual([]);
    expect(readFileSync(api, "utf8")).toBe(before);
  });
});
