import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { parseGrantArgs } from "../../scripts/owner-run/grant";

const ROOT = "/tmp/owner-run-root";

test("a grant by email takes one grant by default", () => {
  expect(
    parseGrantArgs(["--root", ROOT, "--email", "owner@example.test"]),
  ).toEqual({
    kind: "ok",
    args: {
      database: { kind: "local", root: ROOT },
      target: { by: "email", email: "owner@example.test" },
      count: 1,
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
    },
  });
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
  [["--root", ROOT], "exactly one of --email and --user-id"],
  [
    ["--root", ROOT, "--email", "owner@example.test", "--user-id", "user-1"],
    "exactly one of --email and --user-id",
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
