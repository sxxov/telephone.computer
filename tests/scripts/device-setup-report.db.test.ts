import type { PutSetupSummary } from "@common/contracts/http/device-setup";
import { SETUP_SUMMARY_MIN_INTERVAL_MS } from "@common/contracts/limits";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  listSetupProblems,
  parseReportArgs,
} from "../../scripts/device-setup/report";
import { makeDevicesFixture } from "../support/devices-fixture";

// The operator view of stuck or failing setup facts (FT-08, C131; scripts/device-setup-report.ts).

type Fact = PutSetupSummary["facts"][number];
const fact = (
  id: Fact["fact"],
  state: Fact["state"],
  code: string | null = null,
  stuck = false,
): Fact => ({
  fact: id,
  state,
  code,
  since: "2026-10-17T08:00:00Z",
  budgetMs: 600_000,
  stuck,
  counts: [{ name: "conversations", value: 7 }],
});

async function seed() {
  const fixture = await makeDevicesFixture();
  const user = fixture.users[0]!.userId;
  const device = async (index: number) => {
    const id = `report-device-${index}`;
    await fixture.control.run(
      fixture.control.db.insertInto("devices").values({
        id,
        user_id: user,
        installation_id: `report-${index}`,
        created_at: 1000,
        revoked_at: null,
        push_revoked_at: null,
      }),
    );
    return id;
  };
  const report = async (
    deviceId: string,
    network: PutSetupSummary["network"],
    facts: r<Fact[]>,
  ) => {
    fixture.clock.advance(SETUP_SUMMARY_MIN_INTERVAL_MS);
    const result = await fixture.devices.putSetupSummary(
      user,
      deviceId,
      { network, facts },
      fixture.signal,
    );
    expect(result).toEqual({ kind: "stored" });
  };
  // `healthy` is all done; `failing` and `stuck` have one fact each, and `both` has two on two networks;
  // `revoked` fails but is gone.
  const [healthy, failing, stuck, both, revoked] = [
    await device(0),
    await device(1),
    await device(2),
    await device(3),
    await device(4),
  ] as const;
  await report(healthy, "whatsapp", [
    fact("signed_in", "done"),
    fact("sync_running", "working"),
  ]);
  await report(failing, "whatsapp", [
    fact("signed_in", "done"),
    fact("device_registered", "failing", "relay_unreachable"),
  ]);
  await report(stuck, "instagram", [
    fact("history_received", "working", "receiving", true),
  ]);
  await report(both, "whatsapp", [
    fact("push_registered", "failing", "denied"),
  ]);
  await report(both, "facebook_messenger", [
    fact("chat_app_linked", "needs_user", "link_account", true),
  ]);
  await report(revoked, "whatsapp", [fact("signed_in", "failing", "gone")]);
  await fixture.devices.revoke(user, revoked, fixture.signal);
  return { fixture, user, healthy, failing, stuck, both, revoked };
}

function open(url: string) {
  return new Database(fileURLToPath(url), { readonly: true });
}

test("the view lists failing and stuck facts of devices that are not revoked, newest report first, and no healthy ones", async () => {
  const { fixture, user, failing, stuck, both } = await seed();
  const control = open(fixture.url);
  try {
    const report = listSetupProblems(control, 50);
    expect(report.truncated).toBe(false);
    expect(report.unreadable).toBe(0);
    expect(
      report.problems.map((problem) => [
        problem.deviceId,
        problem.network,
        problem.fact.fact,
        problem.fact.state,
        problem.fact.code,
        problem.fact.stuck,
      ]),
    ).toEqual([
      [
        both,
        "facebook_messenger",
        "chat_app_linked",
        "needs_user",
        "link_account",
        true,
      ],
      [both, "whatsapp", "push_registered", "failing", "denied", false],
      [stuck, "instagram", "history_received", "working", "receiving", true],
      [
        failing,
        "whatsapp",
        "device_registered",
        "failing",
        "relay_unreachable",
        false,
      ],
    ]);
    expect(report.problems.every((problem) => problem.userId === user)).toBe(
      true,
    );
    expect(report.problems[0]!.fact.counts).toEqual([
      { name: "conversations", value: 7 },
    ]);
  } finally {
    control.close();
    await fixture.cleanup();
  }
});

test("a long list is cut at the limit and says so", async () => {
  const { fixture } = await seed();
  const control = open(fixture.url);
  try {
    const report = listSetupProblems(control, 3);
    expect(report.problems).toHaveLength(3);
    expect(report.truncated).toBe(true);
    expect(listSetupProblems(control, 4).truncated).toBe(false);
  } finally {
    control.close();
    await fixture.cleanup();
  }
});

test("a stored fact that no longer matches the schema is counted and never printed", async () => {
  const { fixture, failing } = await seed();
  await fixture.control.run(
    sql`UPDATE devices SET setup_summary = json_set(setup_summary, '$.whatsapp.facts[1].title', 'Family chat')
      WHERE id = ${failing}`,
  );
  const control = open(fixture.url);
  try {
    const report = listSetupProblems(control, 50);
    expect(report.unreadable).toBe(1);
    expect(report.problems.map((problem) => problem.deviceId)).not.toContain(
      failing,
    );
    expect(JSON.stringify(report)).not.toContain("Family");
  } finally {
    control.close();
    await fixture.cleanup();
  }
});

test("the command prints one line per fact and a coverage line, with ids, codes and counts only", async () => {
  const { fixture, user, both } = await seed();
  const db = fileURLToPath(fixture.url);
  try {
    const run = async (...args: readonly string[]) => {
      const child = Bun.spawn(
        [
          process.execPath,
          "--no-env-file",
          fileURLToPath(
            new URL("../../scripts/device-setup-report.ts", import.meta.url),
          ),
          ...args,
        ],
        { stdout: "pipe", stderr: "pipe", stdin: "ignore" },
      );
      const [out, err, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { out, err, code };
    };
    const ok = await run("--db", db, "--limit", "3");
    expect(ok.code).toBe(0);
    const lines = ok.out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.at(-1)).toEqual({
      event: "device_setup.report",
      listed: 3,
      truncated: true,
      unreadable: 0,
    });
    expect(lines[0]).toEqual({
      event: "device_setup.problem",
      deviceId: both,
      userId: user,
      network: "facebook_messenger",
      reportedAt: lines[0]!.reportedAt,
      fact: "chat_app_linked",
      state: "needs_user",
      code: "link_account",
      since: "2026-10-17T08:00:00Z",
      budgetMs: 600_000,
      stuck: true,
      counts: [{ name: "conversations", value: 7 }],
    });
    expect(ok.out).not.toContain("@example.test");
    expect((await run()).code).toBe(2);
    expect((await run("--db", `${db}.missing`)).code).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test("the arguments name a control database and an optional limit", () => {
  expect(parseReportArgs(["--db", "run/control.db"])).toEqual({
    kind: "ok",
    args: { db: resolve("run/control.db"), limit: 200 },
  });
  expect(parseReportArgs(["--db", "/c.db", "--limit", "1000"])).toEqual({
    kind: "ok",
    args: { db: "/c.db", limit: 1000 },
  });
  for (const [args, message] of [
    [[], "--db is required"],
    [["--db", ""], "--db is required"],
    [["--db", "/c.db", "--limit", "0"], "whole number from 1 to 1000"],
    [["--db", "/c.db", "--limit", "1001"], "whole number from 1 to 1000"],
    [["--db", "/c.db", "--limit", "2.5"], "whole number from 1 to 1000"],
    [["--db", "/c.db", "--email", "a@b.test"], "email"],
  ] as const) {
    const parsed = parseReportArgs(args);
    if (parsed.kind !== "usage") throw new Error("the arguments were accepted");
    expect(parsed.message).toContain(message);
  }
});
