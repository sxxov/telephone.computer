import { describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { e2eFlags, toolEnv } from "../../scripts/tc/config";
import { COMMANDS } from "../../scripts/tc/help";
import { FAKE_MAIN, FAKE_TREES, runTc } from "../support/tc-host";

const shDir = new URL("../../scripts/tc/sh/", import.meta.url).pathname;
const worktree = `${FAKE_TREES}/AX-02`;
const trees = {
  dirs: [worktree, `${worktree}/node_modules`, `${FAKE_TREES}/UL-71`],
};

describe("help and unknown input", () => {
  test("--help lists every command and exits 0", async () => {
    const { code, out } = await runTc(["--help"]);
    expect(code).toBe(0);
    for (const name of Object.keys(COMMANDS))
      expect(out.join("\n")).toContain(name);
  });

  test("each command answers --help with its own usage, and runs nothing", async () => {
    for (const name of Object.keys(COMMANDS)) {
      const { code, out, host } = await runTc([name, "--help"]);
      expect(code).toBe(0);
      expect(out.join("\n")).toContain(`tc ${name}`);
      expect(host.calls).toEqual([]);
    }
    expect((await runTc(["help", "merge"])).out.join("\n")).toContain(
      "tc merge <commit>",
    );
  });

  test("a bare tc prints the usage on stderr and exits 2", async () => {
    const { code, out, err } = await runTc([]);
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("\n")).toContain("tc: the dev CLI");
  });

  test("an unknown command lists the commands", async () => {
    const { code, err } = await runTc(["frobnicate"]);
    expect(code).toBe(2);
    expect(err[0]).toContain('unknown command "frobnicate"');
    expect(err[0]).toContain("rec-all");
  });

  test("an unknown option names the known ones", async () => {
    const { code, err } = await runTc(["up", "AX-02", "--prot", "8100"], trees);
    expect(code).toBe(2);
    expect(err[0]).toContain("unknown option --prot");
    expect(err[0]).toContain("--port");
  });
});

describe("a missing argument fails with what to pass and the choices", () => {
  test("up and down name the worktrees", async () => {
    const up = await runTc(["up"], trees);
    expect(up.code).toBe(2);
    expect(up.err[0]).toBe("tc up: pass <worktree> (main | . | AX-02 | UL-71)");
    const down = await runTc(["down"]);
    expect(down.err[0]).toContain("tc down: pass a worktree or a port");
  });

  test("rec asks for the platform, the look, the name and the route in turn", async () => {
    expect((await runTc(["rec"])).err[0]).toBe(
      "tc rec: pass <platform> (android | ios)",
    );
    expect((await runTc(["rec", "ios"])).err[0]).toBe(
      "tc rec: pass <look> (light | dark | light-large | dark-large)",
    );
    expect((await runTc(["rec", "ios", "dark"])).err[0]).toContain(
      "pass <name>",
    );
    expect((await runTc(["rec", "ios", "dark", "n"])).err[0]).toContain(
      "pass <route-or-url>",
    );
    expect((await runTc(["rec", "tv", "dark", "n", "chats"])).err[0]).toContain(
      '<platform> "tv" is not one of android | ios',
    );
    expect(
      (await runTc(["rec", "ios", "dark", "../n", "chats"])).err[0],
    ).toContain("letters, digits");
  });

  test("devices, stack, merge and gate say what they need", async () => {
    expect((await runTc(["devices", "book", "ios"])).err[0]).toContain(
      "pass -- and the command",
    );
    expect((await runTc(["devices", "lend"])).err[0]).toContain(
      "status | book <platform> -- <command>",
    );
    expect((await runTc(["stack"])).err[0]).toBe(
      "tc stack: pass a subcommand (up | status)",
    );
    expect((await runTc(["merge", "abc1234"])).err[0]).toContain(
      "pass <commit> <label>",
    );
    expect((await runTc(["merge", "main", "x"])).err[0]).toContain(
      "must be a commit hash",
    );
    expect((await runTc(["gate", "--affected", "--full"])).err[0]).toContain(
      "not both",
    );
    expect((await runTc(["gate", "--rebase"])).err[0]).toContain(
      "--rebase goes with --full",
    );
    expect((await runTc(["look", "ios", "dark"])).err[0]).toContain(
      "pass <route>",
    );
  });

  test("an unknown worktree lists the ones that exist", async () => {
    const { code, err } = await runTc(["gate", "--full", "UL-99"], trees);
    expect(code).toBe(2);
    expect(err[0]).toContain('no worktree "UL-99"');
    expect(err[0]).toContain("AX-02, UL-71");
  });
});

describe("--dry-run only prints", () => {
  const cases: string[][] = [
    ["rec", "android", "light", "n", "chats", "--secs", "3"],
    ["rec-all", "n", "chats"],
    ["look", "ios", "dark", "n", "chats"],
    ["devices", "book", "ios", "--", "echo", "hi"],
    ["gate", "--full", "AX-02"],
    ["merge", "abc1234", "x"],
    ["backlog"],
  ];
  for (const argv of cases) {
    test(argv.join(" "), async () => {
      const { code, out, host } = await runTc(["--dry-run", ...argv], trees);
      expect(code).toBe(0);
      expect(out[0]).toStartWith("would run: ");
      expect(host.calls).toEqual([]);
    });
  }

  test("up and stack up print a plan and start nothing", async () => {
    const up = await runTc(["up", "AX-02", "--dry-run"], trees);
    expect(up.out.join("\n")).toContain("would start Metro on port 8095");
    expect(up.out.at(-1)).toBe("would print: export REC_METRO=8095");
    const stack = await runTc(["stack", "up", "--dry-run"]);
    expect(stack.out[0]).toContain("would start the e2e stack");
    expect(up.host.calls.concat(stack.host.calls)).toEqual([]);
  });

  test("prune lists what it would remove and removes nothing", async () => {
    const { code, host } = await runTc(["prune", "--dry-run"]);
    expect(code).toBe(0);
    expect(host.runs).toHaveLength(1);
    expect(host.runs[0]!.argv.at(-1)).toBe("--dry-run");
  });
});

describe("what changes things never asks without a terminal", () => {
  test("merge without --yes fails, and does not run", async () => {
    const { code, err, host } = await runTc(["merge", "abc1234", "x"]);
    expect(code).toBe(2);
    expect(err[0]).toContain("Pass --yes to go ahead, or --dry-run");
    expect(host.runs).toEqual([]);
    expect(host.asked).toEqual([]);
  });

  test("merge --yes runs merge.sh with the settings from the config module", async () => {
    const { code, host, config } = await runTc([
      "merge",
      "abc1234",
      "x",
      "--rerun-alone",
      "--yes",
    ]);
    expect(code).toBe(0);
    expect(host.runs[0]!.argv).toEqual([
      "bash",
      join(config.shDir, "merge.sh"),
      "abc1234",
      "x",
    ]);
    expect(host.runs[0]!.env).toMatchObject({
      RERUN_ALONE: "1",
      TC_MAIN_ROOT: FAKE_MAIN,
    });
  });

  test("on a terminal merge asks once; a no stops it with exit 1", async () => {
    const no = await runTc(["merge", "abc1234", "x"], {
      tty: true,
      answers: [false],
    });
    expect(no.code).toBe(1);
    expect(no.host.asked).toHaveLength(1);
    expect(no.host.runs).toEqual([]);
    const yes = await runTc(["merge", "abc1234", "x"], {
      tty: true,
      answers: [true],
    });
    expect(yes.code).toBe(0);
    expect(yes.host.runs).toHaveLength(1);
  });

  test("prune lists first, removes only after --yes or a yes", async () => {
    const refused = await runTc(["prune"]);
    expect(refused.code).toBe(2);
    expect(refused.host.runs).toHaveLength(1);
    const yes = await runTc(["prune", "--yes"]);
    expect(yes.host.runs.map((spec) => spec.argv.at(-1))).toEqual([
      "--dry-run",
      join(yes.config.shDir, "prune.sh"),
    ]);
    const asked = await runTc(["prune"], { tty: true, answers: [false] });
    expect(asked.host.runs).toHaveLength(1);
    expect(asked.err.at(-1)).toBe("tc prune: nothing removed");
  });

  test("--verbose prints each command, with every setting", async () => {
    const { err } = await runTc(["backlog", "--verbose"]);
    expect(err[0]).toContain("$ TC_APP=computer.telephone.messenger");
  });
});

describe("the config module and the ported tools", () => {
  test("the e2e flags are the ones main's Metro runs with", () => {
    expect(e2eFlags()).toEqual({
      EXPO_PUBLIC_CONTROL_URL: "http://127.0.0.1:8797",
      EXPO_PUBLIC_E2E_SIGN_IN: "1",
      EXPO_PUBLIC_E2E_SIGN_IN_URL: "http://127.0.0.1:8799",
      EXPO_PUBLIC_PILOT_GRANTS: "1",
    });
  });

  test("device ids come from the config; ANDROID_SERIAL and IOS_UDID still override", async () => {
    const { config } = await runTc(["--help"]);
    expect(config.androidSerial).toBe("emulator-5554");
    expect(config.iosUdid).toBe("3F5A84A3-F5E9-4F22-9DBF-E9BE7B1CE970");
    expect(toolEnv(config)).toMatchObject({
      TC_ANDROID_SERIAL: "emulator-5554",
      TC_IOS_DRIVER_PORT: "22087",
    });
    expect(config.driverDir).toBe(
      `${FAKE_MAIN}/docs/scratch/agents/rec-tool/driver`,
    );
  });

  test("every shell tool parses, and refuses to run outside bun tc", () => {
    const scripts = readdirSync(shDir).filter((name) => name.endsWith(".sh"));
    expect(scripts.length).toBeGreaterThanOrEqual(10);
    for (const script of scripts) {
      execFileSync("bash", ["-n", join(shDir, script)]);
    }
    const bare = { PATH: process.env.PATH ?? "" };
    const rec = spawnSync(
      "bash",
      [join(shDir, "rec.sh"), "android", "light", "n", "chats"],
      { env: bare, encoding: "utf8" },
    );
    expect(rec.status).not.toBe(0);
    expect(rec.stderr).toContain("run it through bun tc");
    const device = spawnSync(
      "bash",
      [join(shDir, "device.sh"), "android", "true"],
      { env: bare, encoding: "utf8" },
    );
    expect(device.status).not.toBe(0);
    expect(device.stderr).toContain("run it through bun tc");
  });
});
