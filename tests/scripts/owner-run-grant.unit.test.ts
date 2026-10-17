import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { parseGrantArgs } from "../../scripts/owner-run/grant";

const ROOT = "/tmp/owner-run-root";
// The plan of a grant that names none: the most generous store plan.
const COMPANY = {
  plan: "company",
  seats: 100,
  monthlyMessages: 5_000_000,
} as const;

test("a grant by email takes one grant by default", () => {
  expect(
    parseGrantArgs(["--root", ROOT, "--email", "owner@example.test"]),
  ).toEqual({
    kind: "ok",
    args: {
      database: { kind: "local", root: ROOT },
      target: { by: "email", email: "owner@example.test" },
      count: 1,
      terms: COMPANY,
    },
  });
});

test("a remote grant names the env file of the database, made absolute", () => {
  expect(
    parseGrantArgs([
      "--remote-env",
      ".secrets/staging/api.env",
      "--email",
      "owner@example.test",
    ]),
  ).toEqual({
    kind: "ok",
    args: {
      database: {
        kind: "remote",
        envFile: resolve(".secrets/staging/api.env"),
      },
      target: { by: "email", email: "owner@example.test" },
      count: 1,
      terms: COMPANY,
    },
  });
});

test("a grant by user id takes a count, and a relative root is made absolute", () => {
  expect(
    parseGrantArgs(["--root", "run", "--user-id", "user-1", "--count", "3"]),
  ).toEqual({
    kind: "ok",
    args: {
      database: { kind: "local", root: resolve("run") },
      target: { by: "id", userId: "user-1" },
      count: 3,
      terms: COMPANY,
    },
  });
});

test("a Space is named by its id and must say its plan, whose terms are the catalogue's or enterprise's own", () => {
  const parsed = (...extra: readonly string[]) =>
    parseGrantArgs([
      "--remote-env",
      "api.env",
      "--group-id",
      "group-1",
      ...extra,
    ]);
  expect(parsed("--plan", "team")).toEqual({
    kind: "ok",
    args: {
      database: { kind: "remote", envFile: resolve("api.env") },
      target: { by: "space", groupId: "group-1" },
      count: 1,
      terms: { plan: "team", seats: 10, monthlyMessages: 1_000_000 },
    },
  });
  const enterprise = parsed(
    "--plan",
    "enterprise",
    "--seats",
    "250",
    "--messages",
    "7000000",
  );
  expect(enterprise).toMatchObject({
    kind: "ok",
    args: {
      target: { by: "space", groupId: "group-1" },
      terms: { plan: "enterprise", seats: 250, monthlyMessages: 7_000_000 },
    },
  });
  // No plan means no change: a Space is never moved to the default plan of a new grant.
  expect(parsed().kind).toBe("usage");
});

test("a grant names a store plan, which gives the catalogue's terms, or enterprise with its own", () => {
  const terms = (...extra: readonly string[]) => {
    const parsed = parseGrantArgs([
      "--root",
      ROOT,
      "--user-id",
      "user-1",
      ...extra,
    ]);
    if (parsed.kind !== "ok") throw new Error(parsed.message);
    return parsed.args.terms;
  };
  expect(terms("--plan", "personal")).toEqual({
    plan: "personal",
    seats: 1,
    monthlyMessages: 50_000,
  });
  expect(terms("--plan", "team")).toEqual({
    plan: "team",
    seats: 10,
    monthlyMessages: 1_000_000,
  });
  expect(
    terms("--plan", "enterprise", "--seats", "250", "--messages", "7000000"),
  ).toEqual({ plan: "enterprise", seats: 250, monthlyMessages: 7_000_000 });
});

function message(argv: readonly string[]): string {
  const parsed = parseGrantArgs(argv);
  if (parsed.kind !== "usage") throw new Error("the arguments were accepted");
  return parsed.message;
}

test.each([
  [["--email", "owner@example.test"], "exactly one of --root and --remote-env"],
  [
    ["--root", ROOT, "--remote-env", "api.env", "--user-id", "user-1"],
    "exactly one of --root and --remote-env",
  ],
  [["--root", "", "--user-id", "user-1"], "--root must not be empty"],
  [
    ["--remote-env", "", "--user-id", "user-1"],
    "--remote-env must not be empty",
  ],
  [["--root", ROOT], "exactly one of --email, --user-id and --group-id"],
  [
    ["--root", ROOT, "--email", "owner@example.test", "--user-id", "user-1"],
    "exactly one of --email, --user-id and --group-id",
  ],
  [
    ["--root", ROOT, "--group-id", "group-1", "--user-id", "user-1"],
    "exactly one of --email, --user-id and --group-id",
  ],
  [["--root", ROOT, "--group-id", "", "--plan", "team"], "a Space's id"],
  [
    ["--root", ROOT, "--group-id", "g".repeat(257), "--plan", "team"],
    "a Space's id",
  ],
  [
    ["--root", ROOT, "--group-id", "group-1"],
    "--plan is personal, team, company or enterprise",
  ],
  [
    ["--root", ROOT, "--group-id", "group-1", "--plan", "team", "--count", "2"],
    "--count is for grants to a person",
  ],
  [["--root", ROOT, "--email", "not an address"], "not an email address"],
  [["--root", ROOT, "--user-id", ""], "--user-id must not be empty"],
  [
    ["--root", ROOT, "--user-id", "user-1", "--count", "0"],
    "whole number from 1 to 10",
  ],
  [
    ["--root", ROOT, "--user-id", "user-1", "--count", "11"],
    "whole number from 1 to 10",
  ],
  [
    ["--root", ROOT, "--user-id", "user-1", "--count", "2.5"],
    "whole number from 1 to 10",
  ],
  [
    ["--root", ROOT, "--user-id", "user-1", "--plan", "gold"],
    "personal, team, company or enterprise",
  ],
  [
    ["--root", ROOT, "--user-id", "user-1", "--plan", "team", "--seats", "50"],
    "for --plan enterprise only",
  ],
  [
    ["--root", ROOT, "--user-id", "user-1", "--plan", "enterprise"],
    "--plan enterprise needs --seats and --messages",
  ],
  [
    [
      "--root",
      ROOT,
      "--user-id",
      "user-1",
      "--plan",
      "enterprise",
      "--seats",
      "0",
      "--messages",
      "100",
    ],
    "--plan enterprise needs --seats and --messages",
  ],
])(
  "arguments %p are refused: %p",
  (argv: readonly string[], reason: string) => {
    expect(message(argv)).toContain(reason);
    expect(message(argv)).toContain("Usage: bun scripts/grant-pilot.ts");
  },
);

test("an unknown flag and a stray word are refused with the usage line", () => {
  expect(message(["--root", ROOT, "--user-id", "user-1", "--force"])).toContain(
    "Usage: bun scripts/grant-pilot.ts",
  );
  expect(message(["--root", ROOT, "--user-id", "user-1", "owner"])).toContain(
    "Usage: bun scripts/grant-pilot.ts",
  );
  expect(message(["--root"])).toContain("Usage: bun scripts/grant-pilot.ts");
});
