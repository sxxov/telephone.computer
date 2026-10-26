import { MACHINE_POOL_POLICY } from "@server/api/limits";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { REGION } from "../../scripts/deploy/backend/names";
import {
  FLY_FILES,
  FlyConfig,
  dockerStages,
  flyConfig,
  read,
  root,
} from "../support/deploy-files";

const api = flyConfig(FLY_FILES.api);
const relay = flyConfig(FLY_FILES.relay);
const workers = flyConfig(FLY_FILES.workers);
const standing = [
  {
    name: "api",
    config: api,
    route: "packages/server/api/src/routes/health.ts",
  },
  {
    name: "notification-relay",
    config: relay,
    route: "packages/server/notification-relay/src/app.ts",
  },
] as const;

function env(config: r<FlyConfig>): Record<string, string> {
  return config.env ?? {};
}

describe("Fly configs", () => {
  test("follow the fly.toml reference, with unknown keys rejected", () => {
    for (const path of Object.values(FLY_FILES))
      expect(flyConfig(path).app).toMatch(/^telephone-computer-/);
    // The validator is strict: a misspelled key or a value outside the reference fails.
    const typo = {
      ...api,
      http_service: { ...api.http_service, min_machine_running: 2 },
    };
    expect(FlyConfig(typo) instanceof type.errors).toBe(true);
    expect(
      FlyConfig({ ...api, primary_region: "iad" }) instanceof type.errors,
    ).toBe(true);
    expect(
      FlyConfig({ ...api, kill_timeout: 301 }) instanceof type.errors,
    ).toBe(true);
    expect(FlyConfig({ ...api, region: "sin" }) instanceof type.errors).toBe(
      true,
    );
  });

  test("build a Dockerfile target that exists and starts a process", () => {
    const stages = dockerStages();
    expect([...stages.keys()].sort()).toEqual(
      expect.arrayContaining(["api", "ingest-worker", "notification-relay"]),
    );
    expect(api.build["build-target"]).toBe("api");
    expect(relay.build["build-target"]).toBe("notification-relay");
    expect(workers.build["build-target"]).toBe("ingest-worker");
    for (const config of [api, relay, workers])
      expect(stages.get(config.build["build-target"])).toMatch(/^CMD \[/m);
  });

  test("name three different apps in one region and leave the build context to the working directory", () => {
    const names = [api.app, relay.app, workers.app];
    expect(new Set(names).size).toBe(3);
    for (const config of [api, relay, workers]) {
      expect<string>(config.primary_region).toBe(REGION);
      // `fly deploy` takes the Dockerfile from the working directory (the repository root).
      expect(config.build).not.toHaveProperty("dockerfile");
    }
  });
});

describe("standing apps", () => {
  test("keep two machines running with no autostop", () => {
    for (const { config } of standing) {
      expect(config.http_service?.min_machines_running).toBeGreaterThanOrEqual(
        2,
      );
      expect(config.http_service?.auto_stop_machines).toBe("off");
      expect(config.http_service?.force_https).toBe(true);
    }
  });

  test("route the public port and check the route that answers /health", () => {
    for (const { config, route } of standing) {
      expect(config.http_service?.internal_port).toBe(Number(env(config).PORT));
      expect(env(config).PRIVATE_PORT).not.toBe(env(config).PORT);
      expect(env(config).PRIVATE_HOST).toBe("fly-local-6pn");
      const paths = config.http_service?.checks.map((check) => check.path);
      expect(paths).toEqual(["/health"]);
      expect(read(route)).toContain('.get("/health"');
    }
  });

  test("drain on SIGTERM and wait longer than the shutdown grace", () => {
    for (const { config } of standing) {
      expect(config.kill_signal).toBe("SIGTERM");
      expect((config.kill_timeout ?? 5) * 1000).toBeGreaterThan(
        Number(env(config).SHUTDOWN_GRACE_MS),
      );
      expect(config.vm?.[0]?.size).toBe("shared-cpu-1x");
    }
  });

  test("migrate the control DB before the API's machines update, and only there", () => {
    expect(api.deploy?.strategy).toBe("rolling");
    const command = api.deploy?.release_command ?? "";
    expect(command).toBe("bun packages/server/api/src/migrate.ts");
    expect(existsSync(join(root, command.split(" ")[1] ?? ""))).toBe(true);
    // The relay migrates its own database at start-up under a lock.
    expect(relay.deploy).toBeUndefined();
    expect(read("packages/server/notification-relay/src/runtime.ts")).toContain(
      "migrateRelayDb(store.db)",
    );
  });

  test("address each other by the names of the Fly files", () => {
    expect(env(api).API_PRIVATE_URL).toBe(
      `http://${api.app}.internal:${env(api).PRIVATE_PORT}`,
    );
    expect(env(api).NOTIFICATION_RELAY_URL).toBe(
      `http://${relay.app}.internal:${env(relay).PORT}`,
    );
    expect(new URL(env(relay).PUBLIC_ORIGIN ?? "").protocol).toBe("https:");
    expect(new URL(env(api).AUTH_BASE_URL ?? "").protocol).toBe("https:");
  });
});

describe("worker pool", () => {
  test("is only an image build: no machine, service or environment in its file", () => {
    expect(workers.http_service).toBeUndefined();
    expect(workers.vm).toBeUndefined();
    expect(workers.env).toBeUndefined();
    expect(workers.deploy).toBeUndefined();
  });

  test("the image serves the job port the machine manager routes to, and clears its own scratch", () => {
    const stage = dockerStages().get("ingest-worker") ?? "";
    expect(stage).toContain(`EXPOSE ${MACHINE_POOL_POLICY.jobPort}`);
    expect(stage).toContain("SCRATCH_DIR=/scratch");
    expect(MACHINE_POOL_POLICY.guest).toEqual({
      cpu_kind: "shared",
      cpus: 1,
      memory_mb: 1024,
    });
  });
});

describe("deploy workflow", () => {
  const workflow = read(".github/workflows/deploy.yml");
  const parsed = Bun.YAML.parse(workflow) as {
    on: { workflow_dispatch: unknown };
    permissions: Record<string, string>;
    jobs: Record<string, { environment?: string; steps: { run?: string }[] }>;
  };

  test("runs only on a manual dispatch, with read-only repository permission", () => {
    expect(Object.keys(parsed.on)).toEqual(["workflow_dispatch"]);
    expect(parsed.permissions).toEqual({ contents: "read" });
  });

  test("takes the Fly token from the repository secret and runs every job in the production environment", () => {
    for (const job of Object.values(parsed.jobs))
      expect(job.environment).toBe("production");
    const tokens = workflow.match(/FLY_API_TOKEN: .*/g) ?? [];
    expect(tokens.length).toBeGreaterThan(0);
    for (const token of tokens)
      expect(token).toBe("FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}");
  });

  test("builds the worker image and never deploys it", () => {
    const commands = [
      ...workflow.matchAll(
        /fly(?:ctl)? deploy[^`]*?ingest-worker\.fly\.toml[^`\n]*(?:\n\s+[^`\n]*)?/g,
      ),
    ].map((match) => match[0].replace(/\s+/g, " "));
    expect(commands.length).toBeGreaterThanOrEqual(1);
    for (const command of commands) expect(command).toContain("--build-only");
  });

  test("names the apps and files the Fly configs define", () => {
    expect(workflow).toContain(`API_APP: ${api.app}`);
    expect(workflow).toContain(`WORKER_APP: ${workers.app}`);
    for (const path of Object.values(FLY_FILES)) {
      expect(existsSync(join(root, path))).toBe(true);
      expect(workflow.includes(path)).toBe(true);
    }
  });
});

describe("app version", () => {
  test("the API accepts the app's own version: MIN_APP_VERSION is never above app.config.ts's", () => {
    const own = (
      /\bversion: "(\d+\.\d+\.\d+)"/.exec(
        read("packages/client/messenger/app.config.ts"),
      )?.[1] ?? ""
    )
      .split(".")
      .map(Number);
    expect(own).toHaveLength(3);
    for (const file of [FLY_FILES.api, "deploy/staging/api.fly.toml"]) {
      const minimum = (flyConfig(file).env?.MIN_APP_VERSION ?? "")
        .split(".")
        .map(Number);
      // Compared part by part from the left, as the API's appVersion middleware does.
      const first = own.findIndex((part, index) => part !== minimum[index]);
      expect(first === -1 || (own[first] ?? 0) > (minimum[first] ?? 0)).toBe(
        true,
      );
    }
  });
});
