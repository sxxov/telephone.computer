import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { FAKE_MAIN, FAKE_TREES, runTc } from "../support/tc-host";

const worktree = `${FAKE_TREES}/AX-02`;
const stateFile = `${FAKE_MAIN}/docs/scratch/agents/tc-state.json`;
const trees = {
  dirs: [worktree, `${worktree}/node_modules`, `${FAKE_TREES}/UL-71`],
};
const running = (url: string): string | undefined =>
  url.endsWith("/status")
    ? "packager-status:running"
    : url.includes("entry.bundle")
      ? "bundle"
      : undefined;

function entry(port: number, pid: number, tree = worktree) {
  return {
    port,
    pid,
    worktree: tree,
    log: `${tree}/.build/tc-metro-${port}.log`,
    startedAt: "2026-10-29T00:00:00Z",
  };
}

describe("tc up", () => {
  test("starts Metro on a free port with the e2e flags, warms both bundles, prints REC_METRO last", async () => {
    const { code, out, err, host } = await runTc(["up", "AX-02"], {
      ...trees,
      fetch: running,
    });
    expect(code).toBe(0);
    expect(out).toEqual(["export REC_METRO=8095"]);
    const [spawn] = host.spawns;
    expect(spawn!.argv).toEqual([
      "bunx",
      "expo",
      "start",
      "--port",
      "8095",
      "--dev-client",
    ]);
    expect(spawn!.cwd).toBe(join(worktree, "packages/client/messenger"));
    expect(spawn!.env).toMatchObject({
      EXPO_PUBLIC_CONTROL_URL: "http://127.0.0.1:8797",
      EXPO_PUBLIC_E2E_SIGN_IN: "1",
      EXPO_PUBLIC_E2E_SIGN_IN_URL: "http://127.0.0.1:8799",
      EXPO_PUBLIC_PILOT_GRANTS: "1",
      RCT_METRO_PORT: "8095",
    });
    expect(spawn!.unsetEnv).toContain("EXPO_PUBLIC_RELAY_URL");
    const saved = JSON.parse(host.files.get(stateFile)!) as {
      metro: { port: number; pid: number; worktree: string }[];
    };
    expect(saved.metro).toMatchObject([{ port: 8095, pid: 4001, worktree }]);
    expect(
      err
        .filter((line) => line.includes("warmed"))
        .map((line) => line.split(" ")[4]),
    ).toEqual(["android", "ios"]);
  });

  test("--verbose prints the Metro command with the e2e flags", async () => {
    const { err } = await runTc(["up", "AX-02", "--no-warm", "--verbose"], {
      ...trees,
      fetch: running,
    });
    expect(err[0]).toContain("$ (cd ");
    expect(err[0]).toContain("EXPO_PUBLIC_E2E_SIGN_IN=1");
  });

  test("--platform narrows the warm-up and --no-warm skips it", async () => {
    const urls: string[] = [];
    const fetch = (url: string) => (urls.push(url), running(url));
    await runTc(["up", "AX-02", "--platform", "android"], { ...trees, fetch });
    expect(
      urls
        .filter((url) => url.includes("entry.bundle"))
        .map((url) => /platform=(\w+)/.exec(url)![1]),
    ).toEqual(["android"]);
    urls.length = 0;
    await runTc(["up", "AX-02", "--no-warm"], { ...trees, fetch });
    expect(urls.some((url) => url.includes("entry.bundle"))).toBe(false);
  });

  test("skips ports in use and ports tc already handed out", async () => {
    const files = {
      [stateFile]: JSON.stringify({
        metro: [entry(8096, 77, `${FAKE_TREES}/UL-71`)],
      }),
    };
    const { out } = await runTc(["up", "AX-02", "--no-warm"], {
      ...trees,
      files,
      busyPorts: [8095, 8097],
      fetch: running,
    });
    expect(out).toEqual(["export REC_METRO=8098"]);
  });

  test("refuses main's 8086, a busy port and a bad port", async () => {
    expect(
      (await runTc(["up", "AX-02", "--port", "8086"], trees)).err[0],
    ).toContain("main's Metro");
    expect(
      (
        await runTc(["up", "AX-02", "--port", "8100"], {
          ...trees,
          busyPorts: [8100],
        })
      ).err[0],
    ).toContain("port 8100 is in use");
    expect(
      (await runTc(["up", "AX-02", "--port", "80"], trees)).err[0],
    ).toContain("is not a port");
  });

  test("needs node_modules in the worktree", async () => {
    const { code, err, host } = await runTc(["up", "UL-71"], trees);
    expect(code).toBe(2);
    expect(err[0]).toContain("run bun install there first");
    expect(host.spawns).toEqual([]);
  });

  test("a Metro that never answers is stopped and forgotten", async () => {
    const { code, err, host } = await runTc(["up", "AX-02", "--no-warm"], {
      ...trees,
      fetch: () => undefined,
    });
    expect(code).toBe(2);
    expect(err.at(-1)).toContain("did not come up");
    expect(host.alive.size).toBe(0);
    expect(JSON.parse(host.files.get(stateFile)!)).toEqual({ metro: [] });
  });

  test("a bundle that does not build is stopped and forgotten", async () => {
    const fetch = (url: string) =>
      url.includes("entry.bundle") ? undefined : running(url);
    const { code, err, host } = await runTc(["up", "AX-02"], {
      ...trees,
      fetch,
    });
    expect(code).toBe(2);
    expect(err.at(-1)).toContain("bundle did not build");
    expect(host.calls).toContain("signal 4001 SIGTERM");
  });

  test("a corrupt state file is a usage error, not a crash", async () => {
    const { code, err } = await runTc(["up", "AX-02"], {
      ...trees,
      files: { [stateFile]: "{nope" },
    });
    expect(code).toBe(2);
    expect(err[0]).toContain("is not JSON");
  });
});

describe("tc down", () => {
  const state = {
    metro: [entry(8101, 501), entry(8102, 502, `${FAKE_TREES}/UL-71`)],
  };
  const files = { [stateFile]: JSON.stringify(state) };

  test("stops one Metro by port, or by worktree name, and forgets only it", async () => {
    const byPort = await runTc(["down", "8101"], {
      files,
      stubborn: [],
      nextPid: 600,
    });
    const left = JSON.parse(byPort.host.files.get(stateFile)!) as {
      metro: { port: number }[];
    };
    expect(left.metro.map((m) => m.port)).toEqual([8102]);
    expect(byPort.host.calls).toContain("signal 501 SIGTERM");
    const byName = await runTc(["down", "UL-71"], { files });
    expect(
      byName.host.calls.filter((call) => call.startsWith("signal")),
    ).toEqual(["signal 502 SIGTERM"]);
    const byRelative = await runTc(
      ["down", "../telephone.computer-worktrees/UL-71/"],
      { files },
    );
    expect(
      byRelative.host.calls.filter((call) => call.startsWith("signal")),
    ).toEqual(["signal 502 SIGTERM"]);
  });

  test("escalates to SIGKILL when a Metro ignores SIGTERM", async () => {
    const { host } = await runTc(["down", "8101"], { files, stubborn: [501] });
    expect(host.calls.filter((call) => call.startsWith("signal"))).toEqual([
      "signal 501 SIGTERM",
      "signal 501 SIGKILL",
    ]);
  });

  test("never stops main's 8086, and never what tc did not start", async () => {
    const main = await runTc(["down", "8086"], { files });
    expect(main.code).toBe(2);
    expect(main.err[0]).toContain("tc never stops it");
    const other = await runTc(["down", "9999"], { files });
    expect(other.err[0]).toContain("was not started by tc up");
    expect(other.err[0]).toContain("8101 (");
    expect(
      [...main.host.calls, ...other.host.calls].filter((call) =>
        call.startsWith("signal"),
      ),
    ).toEqual([]);
  });

  test("a state entry for 8086 still cannot be stopped", async () => {
    const poisoned = {
      [stateFile]: JSON.stringify({ metro: [entry(8086, 9)] }),
    };
    const { code, host } = await runTc(["down", "8086"], { files: poisoned });
    expect(code).toBe(2);
    expect(host.calls).toEqual([]);
  });

  test("--dry-run says what it would stop and signals nothing", async () => {
    const { out, host } = await runTc(["down", "8101", "--dry-run"], { files });
    expect(out[0]).toContain("would stop Metro 8101 (pid 501");
    expect(host.calls).toEqual([]);
  });
});

describe("tc stack", () => {
  const pidFile = `${FAKE_MAIN}/docs/scratch/agents/tc-stack.pid`;
  const logFile = `${FAKE_MAIN}/docs/scratch/agents/tc-stack.log`;

  test("up refuses when the ports answer, and when a pid file is alive", async () => {
    const busy = await runTc(["stack", "up"], { busyPorts: [8797] });
    expect(busy.code).toBe(2);
    expect(busy.err[0]).toContain("already running");
    expect(busy.host.spawns).toEqual([]);
    const pid = await runTc(["stack", "up"], {
      files: { [pidFile]: "321\n" },
      stubborn: [321],
    });
    expect(pid.err[0]).toContain("pid 321");
    expect(pid.host.spawns).toEqual([]);
  });

  test("up starts it in the main checkout, records the pid and waits for the ready line", async () => {
    const host = await runTc(["stack", "up"], { nextPid: 900 });
    // The fake log never says ready: the start is stopped and the pid file removed, with the log named.
    expect(host.code).toBe(2);
    expect(host.host.spawns[0]).toMatchObject({
      argv: [
        "bun",
        "--no-env-file",
        "scripts/mobile-e2e-stack.ts",
        "--port",
        "8797",
      ],
      cwd: FAKE_MAIN,
    });
    expect(host.host.calls).toContain("signal 901 SIGTERM");
    expect(host.err.at(-1)).toContain(logFile);
  });

  test("up waits for the ready line, writes the pid file and prints no ids", async () => {
    const logText = '{"event":"mobile_e2e.ready","spaces":{"secret":"x"}}';
    const { code, out, host } = await runTc(["stack", "up"], {
      nextPid: 900,
      logText,
    });
    expect(code).toBe(0);
    expect(host.files.get(pidFile)).toBe("901\n");
    expect(out).toEqual([
      `stack: ready on 8797-8799 (pid 901, log ${logFile})`,
    ]);
  });

  test("status says whether it runs and who started it, and exits 1 when it is down", async () => {
    const down = await runTc(["stack", "status"]);
    expect(down.code).toBe(1);
    expect(down.out[0]).toContain("not running");
    const tc = await runTc(["stack", "status"], {
      busyPorts: [8797, 8799],
      files: { [pidFile]: "321\n" },
      stubborn: [321],
    });
    expect(tc.code).toBe(0);
    expect(tc.out[0]).toBe(
      "stack: running, listening on 8797, 8799; started by tc, pid 321",
    );
    const other = await runTc(["stack", "status"], { busyPorts: [8797] });
    expect(other.out[0]).toContain("not started by tc");
  });
});
