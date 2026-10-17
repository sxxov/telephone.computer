import { AppError } from "@server/common/platform/errors";
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  describeFailure,
  resolveGrantDatabase,
} from "../../scripts/owner-run/grant-database";
import { makeTempDir } from "../support/tmp";

const directory = await makeTempDir("grant-database-");
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

const TOKEN = "tok-SECRET-0123456789abcdef";
const URL_VALUE = "libsql://staging-control-org.turso.io";

function envFile(name: string, lines: readonly string[]): string {
  const path = join(directory, name);
  writeFileSync(path, `${lines.join("\n")}\n`);
  return path;
}

function remote(path: string) {
  return resolveGrantDatabase({ kind: "remote", envFile: path });
}

test("a local database is the control.db of the stack's root, with a long busy timeout", () => {
  const root = join(directory, "stack");
  mkdirSync(root);
  expect(resolveGrantDatabase({ kind: "local", root })).toMatchObject({
    kind: "invalid",
    message: expect.stringContaining("no control database at"),
  });
  const file = join(root, "control.db");
  writeFileSync(file, "");
  expect(resolveGrantDatabase({ kind: "local", root })).toEqual({
    kind: "ok",
    connection: {
      url: pathToFileURL(file).href,
      busyTimeoutMs: 10_000,
      secrets: [],
    },
  });
});

test("a remote database takes its URL and token from the env file and marks them secret", () => {
  const path = envFile("api.env", [
    "OPENAI_API_KEY=unrelated",
    `CONTROL_DB_URL=${URL_VALUE}`,
    `CONTROL_DB_AUTH_TOKEN="${TOKEN}"`,
  ]);
  expect(remote(path)).toEqual({
    kind: "ok",
    connection: {
      url: URL_VALUE,
      authToken: TOKEN,
      secrets: [URL_VALUE, "staging-control-org.turso.io", TOKEN],
    },
  });
});

test("a file URL needs no token", () => {
  const path = envFile("file.env", ["CONTROL_DB_URL=file:///tmp/control.db"]);
  expect(remote(path)).toMatchObject({
    kind: "ok",
    connection: { url: "file:///tmp/control.db" },
  });
});

test.each([
  ["a missing file", "missing.env", undefined, "no such env file"],
  [
    "no URL",
    "no-url.env",
    [`CONTROL_DB_AUTH_TOKEN=${TOKEN}`],
    "CONTROL_DB_URL",
  ],
  [
    "a URL that is not one",
    "not-url.env",
    ["CONTROL_DB_URL=not a url"],
    "not a libsql, https, http or file URL",
  ],
  [
    "a scheme the client refuses",
    "scheme.env",
    [`CONTROL_DB_URL=ftp://host.example`, `CONTROL_DB_AUTH_TOKEN=${TOKEN}`],
    "not a libsql, https, http or file URL",
  ],
  [
    "a libsql URL without a token",
    "no-token.env",
    [`CONTROL_DB_URL=${URL_VALUE}`],
    "CONTROL_DB_AUTH_TOKEN",
  ],
] as const)(
  "%s is refused without echoing a value",
  (_name, file, lines, reason) => {
    const path =
      lines === undefined ? join(directory, file) : envFile(file, lines);
    const result = remote(path);
    expect(result.kind).toBe("invalid");
    const message = result.kind === "invalid" ? result.message : "";
    expect(message).toContain(reason);
    expect(message).not.toContain(TOKEN);
    expect(message).not.toContain("host.example");
  },
);

test("a failure is one line of codes and messages down its causes, with every secret replaced", () => {
  const secrets = [URL_VALUE, "staging-control-org.turso.io", TOKEN];
  const failure = new AppError("control_db_open_failed", {
    cause: new Error(
      `fetch failed for ${URL_VALUE}\nENOTFOUND staging-control-org.turso.io (authorization: Bearer ${TOKEN})`,
    ),
  });
  const text = describeFailure(failure, secrets);
  expect(text).toBe(
    "control_db_open_failed: fetch failed for *** ENOTFOUND *** (authorization: Bearer ***)",
  );
  expect(text).not.toContain("\n");
  expect(describeFailure("a string", secrets)).toBe("unknown error");
});
