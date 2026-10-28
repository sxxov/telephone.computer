import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { RunSpec } from "../../scripts/tc/host";
import { FAKE_MAIN, FAKE_TREES, runTc } from "../support/tc-host";

const worktree = `${FAKE_TREES}/AX-02`;
const trees = { dirs: [worktree, `${FAKE_TREES}/UL-71`] };
const sh = `${FAKE_MAIN}/scripts/tc/sh`;

describe("tc rec, rec-all and look", () => {
  test("rec books the platform's device, then runs the recorder with the options untouched", async () => {
    const { code, host } = await runTc([
      "rec",
      "ios",
      "dark",
      "chat-open",
      "chats",
      "--secs",
      "3",
      "--tap",
      "0.5,0.36@1.2",
      "--expect",
      "Jom makan",
      "--metro",
      "8101",
    ]);
    expect(code).toBe(0);
    expect(host.runs[0]!.argv).toEqual([
      "bash",
      `${sh}/device.sh`,
      "ios",
      "bash",
      `${sh}/rec.sh`,
      "ios",
      "dark",
      "chat-open",
      "chats",
      "--secs",
      "3",
      "--tap",
      "0.5,0.36@1.2",
      "--expect",
      "Jom makan",
      "--metro",
      "8101",
    ]);
    expect(host.runs[0]!.env).toMatchObject({
      TC_IOS_UDID: "3F5A84A3-F5E9-4F22-9DBF-E9BE7B1CE970",
      TC_REC_OUT: `${FAKE_MAIN}/docs/scratch/agents/rec-out`,
    });
  });

  test("inside a booking of that platform it does not book again; another platform it does", async () => {
    const inside = await runTc(["rec", "android", "light", "n", "chats"], {
      env: { TC_BOOKED: "android" },
    });
    expect(inside.host.runs[0]!.argv.slice(0, 2)).toEqual([
      "bash",
      `${sh}/rec.sh`,
    ]);
    const other = await runTc(["rec", "ios", "light", "n", "chats"], {
      env: { TC_BOOKED: "android" },
    });
    expect(other.host.runs[0]!.argv[1]).toBe(`${sh}/device.sh`);
  });

  test("the recorder's exit code is tc's: 3 is a wrong screen", async () => {
    const { code } = await runTc(
      ["rec", "android", "light", "n", "chats", "--expect", "x"],
      { run: () => ({ code: 3, stdout: "" }) },
    );
    expect(code).toBe(3);
  });

  test("look is a still; without a name it is named from the platform, look and route", async () => {
    const named = await runTc([
      "look",
      "android",
      "light",
      "chats-still",
      "chats",
      "--expect",
      "Chats",
    ]);
    expect(named.host.runs[0]!.argv.slice(5)).toEqual([
      "android",
      "light",
      "chats-still",
      "chats",
      "--still",
      "--expect",
      "Chats",
    ]);
    const bare = await runTc(["look", "ios", "dark", "ui-catalogue/chip-bar"]);
    expect(bare.host.runs[0]!.argv.slice(5, 9)).toEqual([
      "ios",
      "dark",
      "ios-dark-ui-catalogue-chip-bar",
      "ui-catalogue/chip-bar",
    ]);
    expect(bare.host.runs[0]!.argv).toContain("--still");
    expect(
      (await runTc(["look", "ios", "dark", "a", "b", "c"])).err[0],
    ).toContain("too many arguments");
  });

  test("rec-all runs the both-platforms script, which books each platform itself", async () => {
    const { host } = await runTc([
      "rec-all",
      "chat-open",
      "chats",
      "--secs",
      "3",
    ]);
    expect(host.runs[0]!.argv).toEqual([
      "bash",
      `${sh}/rec-all.sh`,
      "chat-open",
      "chats",
      "--secs",
      "3",
    ]);
  });
});

describe("tc devices", () => {
  test("status reads each lock, even under --dry-run", async () => {
    const run = (spec: r<RunSpec>) =>
      spec.argv[2] === "ios"
        ? { code: 0, stdout: "00:12:01 /x rec.sh\n" }
        : { code: 0, stdout: "" };
    const { code, out, host } = await runTc(["devices", "--dry-run"], { run });
    expect(code).toBe(0);
    expect(out).toEqual(["android: free", "ios: 00:12:01 /x rec.sh"]);
    expect(host.runs.map((spec) => spec.argv.slice(2))).toEqual([
      ["android", "--status"],
      ["ios", "--status"],
    ]);
  });

  test("book holds the platform for the command and passes its exit code", async () => {
    const { code, host } = await runTc(
      ["devices", "book", "android", "--", "bash", "-c", "echo hi"],
      { run: () => ({ code: 7, stdout: "" }) },
    );
    expect(code).toBe(7);
    expect(host.runs[0]!.argv).toEqual([
      "bash",
      `${sh}/device.sh`,
      "android",
      "bash",
      "-c",
      "echo hi",
    ]);
  });

  test("tc's own flags after -- belong to the command", async () => {
    const { host } = await runTc([
      "devices",
      "book",
      "ios",
      "--",
      "bun",
      "tc",
      "rec",
      "ios",
      "dark",
      "n",
      "chats",
      "--yes",
    ]);
    expect(host.runs[0]!.argv.at(-1)).toBe("--yes");
  });
});

describe("tc gate", () => {
  const withScript = (tree: string) => ({
    ...trees,
    files: {
      [`${tree}/package.json`]: JSON.stringify({
        scripts: { "test:affected": "bun scripts/affected.ts" },
      }),
    },
  });

  test("--affected is the default: the static checks, then bun run test:affected, then GATE_OK", async () => {
    for (const argv of [
      ["gate", "AX-02"],
      ["gate", "--affected", "AX-02"],
    ]) {
      const { code, host, out } = await runTc(argv, withScript(worktree));
      expect(code).toBe(0);
      expect(host.runs.map((run) => run.argv.at(-1))).toEqual([
        "scripts/guard.ts",
        "format:check",
        "lint",
        "typecheck",
        "typecheck:mobile",
        "knip",
        "test:affected",
      ]);
      expect(host.runs.every((run) => run.cwd === worktree)).toBe(true);
      expect(out.at(-1)).toBe("GATE_OK");
    }
  });

  test("--affected runs every step and names what failed", async () => {
    const { code, host, out } = await runTc(["gate", "AX-02"], {
      ...withScript(worktree),
      run: (spec) => ({
        code: spec.argv.at(-1) === "lint" ? 1 : 0,
        stdout: "",
      }),
    });
    expect(code).toBe(1);
    expect(host.runs).toHaveLength(7);
    expect(out.at(-1)).toBe("GATE_FAIL (lint)");
  });

  test("--affected without the script says so and exits 2; nothing runs", async () => {
    const { code, err, host } = await runTc(["gate", "AX-02"], {
      ...trees,
      files: { [`${worktree}/package.json`]: "{}" },
    });
    expect(code).toBe(2);
    expect(err[0]).toContain("no test:affected script yet (AX-01 adds it)");
    expect(host.runs).toEqual([]);
  });

  test("--full runs the gate script on the worktree; --rebase passes through", async () => {
    const plain = await runTc(["gate", "--full", "UL-71"], trees);
    expect(plain.host.runs[0]!.argv).toEqual([
      "bash",
      join(sh, "gate.sh"),
      `${FAKE_TREES}/UL-71`,
    ]);
    const rebased = await runTc(["gate", "--full", "--rebase", "UL-71"], trees);
    expect(rebased.host.runs[0]!.argv.at(-1)).toBe("--rebase");
  });

  test("the gate's exit code is tc's", async () => {
    const { code } = await runTc(["gate", "--full", "UL-71"], {
      ...trees,
      run: () => ({ code: 1, stdout: "" }),
    });
    expect(code).toBe(1);
  });
});
