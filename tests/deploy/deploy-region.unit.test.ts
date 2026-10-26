import { describe, expect, test } from "bun:test";
import {
  flyMachineClone,
  flyMachineDestroy,
} from "../../scripts/deploy/backend/commands";
import {
  createRunner,
  type Command,
  type Spawn,
} from "../../scripts/deploy/backend/exec";
import { STAGING } from "../../scripts/deploy/backend/names";
import { moveToRegion } from "../../scripts/deploy/backend/region";
import type { Deps } from "../../scripts/deploy/backend/steps";
import { planSteps } from "../../scripts/deploy/backend/targets";

// Moving an app's machines into the environment's region, against a fake Fly account that holds machines: the new
// machines start first, the old ones are destroyed only once the new ones pass their checks, and a rerun carries on.

const APP = STAGING.apps.api;
const HERE = STAGING.region;

type FakeMachine = {
  id: string;
  state: string;
  region: string;
  checks: { status: string }[];
};

const machine = (id: string, region: string, status = "passing") => ({
  id,
  state: "started",
  region,
  checks: [{ status }],
});

/** A Fly account with one app. Copies report `unhealthyFor` failing listings before they pass. */
function fakeApp(machines: wr<FakeMachine[]>, unhealthyFor = 0, never = false) {
  const ran: string[] = [];
  let copies = 0;
  let listings = 0;
  const spawn: Spawn = (command) => {
    const line = command.argv.join(" ");
    ran.push(line);
    const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });
    if (line.startsWith("fly machine list")) {
      listings++;
      const passing = !never && listings > unhealthyFor + 1;
      return Promise.resolve(
        ok(
          JSON.stringify(
            machines.map((item) =>
              item.id.startsWith("copy")
                ? {
                    ...item,
                    checks: [{ status: passing ? "passing" : "critical" }],
                  }
                : item,
            ),
          ),
        ),
      );
    }
    if (line.startsWith("fly machine clone")) {
      copies++;
      machines.push(machine(`copy${copies}`, command.argv[5] ?? ""));
    }
    if (line.startsWith("fly machine destroy")) {
      const index = machines.findIndex((item) => item.id === command.argv[3]);
      if (index >= 0) machines.splice(index, 1);
    }
    return Promise.resolve(ok(""));
  };
  const x = createRunner({
    env: STAGING,
    dryRun: false,
    repo: "/repo",
    spawn,
    print: () => undefined,
    secrets: () => [],
  });
  const deps: Deps = {
    x,
    settings: {
      env: STAGING,
      repo: "/repo",
      secretsDir: "/repo/.secrets/staging",
      ownerSecretsDir: "/repo/.secrets",
      envFile: "/repo/.env",
      org: "org",
      rev: "HEAD",
      tursoOrg: undefined,
    },
    http: () => Promise.reject(new Error("no request")),
    sleep: () => Promise.resolve(),
  };
  return { deps, ran, machines };
}

const LIST = `fly machine list --app ${APP} --json`;
const clone = (id: string) =>
  `fly machine clone ${id} --region ${HERE} --app ${APP}`;
const destroy = (id: string) =>
  `fly machine destroy ${id} --force --app ${APP}`;

describe("moving an app into the region", () => {
  test("starts copies in the region, waits for them to be healthy, then destroys the old machines", async () => {
    const { deps, ran, machines } = fakeApp([
      machine("old1", "sin"),
      machine("old2", "sin"),
    ]);
    await moveToRegion(deps, APP, 2);
    expect(ran).toEqual([
      LIST,
      clone("old1"),
      clone("old2"),
      LIST,
      destroy("old1"),
      destroy("old2"),
    ]);
    expect(machines.map((item) => item.region)).toEqual([HERE, HERE]);
    // A second run lists the machines and changes nothing.
    ran.length = 0;
    await moveToRegion(deps, APP, 2);
    expect(ran).toEqual([LIST]);
  });

  test("destroys nothing until the copies pass their checks", async () => {
    const { deps, ran } = fakeApp(
      [machine("old1", "sin"), machine("old2", "sin")],
      2,
    );
    await moveToRegion(deps, APP, 2);
    const lastList = ran.lastIndexOf(LIST);
    expect(ran.filter((line) => line === LIST)).toHaveLength(4);
    expect(ran.slice(0, 3)).toEqual([LIST, clone("old1"), clone("old2")]);
    expect(ran.slice(lastList + 1)).toEqual([destroy("old1"), destroy("old2")]);
  });

  test("stops with the old machines still running when the copies never become healthy", async () => {
    const { deps, ran, machines } = fakeApp(
      [machine("old1", "sin"), machine("old2", "sin")],
      0,
      true,
    );
    await expect(moveToRegion(deps, APP, 2)).rejects.toThrow(
      "copy1 has a check critical; copy2 has a check critical",
    );
    expect(ran.some((line) => line.startsWith("fly machine destroy"))).toBe(
      false,
    );
    expect(machines.map((item) => item.id)).toEqual([
      "old1",
      "old2",
      "copy1",
      "copy2",
    ]);
  });

  test("carries on after an interruption: no more copies than are missing, and the old ones go", async () => {
    const whole = fakeApp([
      machine("old1", "sin"),
      machine("old2", "sin"),
      machine("new1", HERE),
      machine("new2", HERE),
    ]);
    await moveToRegion(whole.deps, APP, 2);
    expect(whole.ran).toEqual([LIST, LIST, destroy("old1"), destroy("old2")]);
    const half = fakeApp([machine("old1", "sin"), machine("new1", HERE)]);
    await moveToRegion(half.deps, APP, 2);
    expect(half.ran).toEqual([LIST, clone("old1"), LIST, destroy("old1")]);
    expect(half.machines.map((item) => item.region)).toEqual([HERE, HERE]);
  });

  test("moves an app that has fewer machines than it keeps, and does nothing when all are in the region", async () => {
    const small = fakeApp([machine("old1", "sin")]);
    await moveToRegion(small.deps, APP, 2);
    expect(small.ran).toEqual([LIST, clone("old1"), LIST, destroy("old1")]);
    const done = fakeApp([machine("a1", HERE), machine("a2", HERE)]);
    await moveToRegion(done.deps, APP, 2);
    expect(done.ran).toEqual([LIST]);
  });

  test("a dry run lists the commands it might run and runs none", async () => {
    const { deps, ran } = fakeApp([]);
    const lines: string[] = [];
    const dry: Deps = {
      ...deps,
      x: createRunner({
        env: STAGING,
        dryRun: true,
        repo: "/repo",
        spawn: () => Promise.reject(new Error("a dry run runs nothing")),
        print: (line) => lines.push(line.trim()),
        secrets: () => [],
      }),
    };
    await moveToRegion(dry, APP, 2);
    expect(lines).toEqual([
      `read    ${LIST}`,
      `change  fly machine clone <machine> --region ${HERE} --app ${APP}`,
      `change  fly machine destroy <machine> --force --app ${APP}`,
    ]);
    expect(ran).toEqual([]);
  });

  test("refuses a machine id that is not a plain id, before any command", async () => {
    const { deps, ran } = fakeApp([machine("--all", "sin")]);
    await expect(moveToRegion(deps, APP, 2)).rejects.toThrow(
      "unexpected `fly machine list --json` output",
    );
    expect(ran).toEqual([LIST]);
  });
});

describe("the guard", () => {
  test("allows these commands only on the environment's own apps", async () => {
    const { deps, ran } = fakeApp([]);
    await deps.x.run(flyMachineClone(APP, "m1", HERE));
    await deps.x.run(flyMachineDestroy(APP, "m1"));
    expect(ran).toEqual([clone("m1"), destroy("m1")]);
    const refused: Command[] = [
      flyMachineClone("telephone-computer-api", "m1", HERE),
      flyMachineDestroy("telephone-computer-api", "m1"),
      flyMachineDestroy("telephone-computer", "m1"),
      { effect: "change", argv: flyMachineDestroy(APP, "m1").argv },
      {
        ...flyMachineDestroy(APP, "m1"),
        argv: ["fly", "machine", "destroy", "m1", "--app", "other-app"],
      },
    ];
    for (const command of refused)
      await expect(deps.x.run(command)).rejects.toThrow(/refusing/);
    await expect(
      moveToRegion(deps, "telephone-computer-api", 2),
    ).rejects.toThrow(/refusing/);
    expect(ran).toHaveLength(2);
  });

  test("only the standing apps move: the relay and the API, after the deploy and before the scale", () => {
    for (const target of ["relay", "api"] as const) {
      const names = planSteps(STAGING, target).map((step) => step.name);
      const move = names.indexOf(`${target}/move-region`);
      expect(move).toBeGreaterThan(names.indexOf(`${target}/deploy`));
      expect(move).toBeLessThan(names.indexOf(`${target}/scale`));
    }
    expect(
      planSteps(STAGING, "workers").some((step) =>
        step.name.includes("move-region"),
      ),
    ).toBe(false);
  });
});
