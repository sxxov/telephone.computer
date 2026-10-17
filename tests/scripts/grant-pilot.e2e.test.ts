import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { afterAll, expect, test } from "bun:test";
import { sql } from "kysely";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeControlDb } from "../support/control-db-fixture";
import { makeTempDir } from "../support/tmp";

// `scripts/grant-pilot.ts` as the owner runs it: a child process against a migrated control DB, reached either
// through the owner-run stack's root (--root) or through an api.env (--remote-env, as for staging, C133). A
// `file:` URL stands in for the remote database: the client, the grant and the output are the same.

const script = fileURLToPath(
  new URL("../../scripts/grant-pilot.ts", import.meta.url),
);
const TOKEN = "tok-SECRET-0123456789abcdef";
const EMAIL = "Person.One@Example.test";

const directory = await makeTempDir("grant-pilot-");
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

async function grant(args: readonly string[]) {
  const child = Bun.spawn(["bun", "--no-env-file", script, ...args], {
    env: { PATH: process.env.PATH ?? "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode, output: stdout + stderr };
}

async function withDatabase(
  body: (control: ControlDb, url: string, envFile: string) => Promise<void>,
) {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    await fixture.control.run(
      sql`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
        VALUES ('person-1', 'Person', ${EMAIL}, 1, '2026-10-17', '2026-10-17')`,
    );
    const envFile = join(directory, `${crypto.randomUUID()}.env`);
    writeFileSync(
      envFile,
      `CONTROL_DB_URL=${fixture.url}\nCONTROL_DB_AUTH_TOKEN=${TOKEN}\n`,
    );
    await body(fixture.control, fixture.url, envFile);
  } finally {
    await fixture.cleanup();
  }
}

async function grantCount(control: ControlDb, tenant: string): Promise<number> {
  const result = await control.run(
    sql`SELECT COUNT(*) AS n FROM pilot_grants WHERE tenant_id = ${tenant} AND consumed_group_id IS NULL`,
  );
  return result.rows[0]?.n as number;
}

test("a remote grant through an api.env adds unused grants and prints one line without the email, URL or token", async () => {
  await withDatabase(async (control, url, envFile) => {
    const result = await grant([
      "--remote-env",
      envFile,
      "--email",
      EMAIL.toLowerCase(),
      "--count",
      "2",
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      event: "grant_pilot.granted",
      kind: "granted",
      userId: "person-1",
      plan: "company",
      granted: 2,
      available: 2,
    });
    expect(await grantCount(control, "person-1")).toBe(2);
    for (const secret of [TOKEN, url, EMAIL, EMAIL.toLowerCase()])
      expect(result.output).not.toContain(secret);
    // A second run adds to the person's unused grants.
    const again = await grant([
      "--remote-env",
      envFile,
      "--user-id",
      "person-1",
    ]);
    expect(JSON.parse(again.stdout)).toMatchObject({
      granted: 1,
      available: 3,
    });
  });
});

test("a grant through the stack's root prints the same line", async () => {
  await withDatabase(async (control, url) => {
    const root = dirname(new URL(url).pathname);
    const result = await grant(["--root", root, "--user-id", "person-1"]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      event: "grant_pilot.granted",
      kind: "granted",
      userId: "person-1",
      plan: "company",
      granted: 1,
      available: 1,
    });
    expect(await grantCount(control, "person-1")).toBe(1);
  });
});

test("a person who has not signed in gets nothing, and the answer does not name them", async () => {
  await withDatabase(async (control, url, envFile) => {
    const result = await grant([
      "--remote-env",
      envFile,
      "--email",
      "nobody@example.test",
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("no such user");
    expect(result.output).not.toContain("nobody@example.test");
    expect(await grantCount(control, "nobody")).toBe(0);
  });
});

test("a remote database that refuses the token fails with no URL or token in the output", async () => {
  const refusing = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) =>
      new Response(
        `refused ${request.headers.get("authorization")} at ${request.url}`,
        { status: 401 },
      ),
  });
  try {
    const url = `http://127.0.0.1:${refusing.port}`;
    const envFile = join(directory, "refused.env");
    writeFileSync(
      envFile,
      `CONTROL_DB_URL=${url}\nCONTROL_DB_AUTH_TOKEN=${TOKEN}\n`,
    );
    const result = await grant(["--remote-env", envFile, "--email", EMAIL]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("grant failed");
    for (const secret of [TOKEN, url, EMAIL])
      expect(result.output).not.toContain(secret);
  } finally {
    await refusing.stop(true);
  }
});

test("a missing local database or env file fails before connecting", async () => {
  const noRoot = await grant(["--root", directory, "--user-id", "person-1"]);
  expect(noRoot.exitCode).toBe(1);
  expect(noRoot.stderr).toContain("no control database");
  const noEnv = await grant([
    "--remote-env",
    join(directory, "absent.env"),
    "--user-id",
    "person-1",
  ]);
  expect(noEnv.exitCode).toBe(1);
  expect(noEnv.stderr).toContain("no such env file");
  const both = await grant([
    "--root",
    directory,
    "--remote-env",
    "x",
    "--user-id",
    "p",
  ]);
  expect(both.exitCode).toBe(2);
});

/** A Space an operator grant funds, with its owner as the one member. */
async function seedSpace(
  control: ControlDb,
  source: "operator" | "store" = "operator",
) {
  await control.batch([
    control.db.insertInto("groups").values({
      id: "space-1",
      status: "active",
      name: "Space",
      owner_tenant_id: "person-1",
      created_at: 1,
    }),
    control.db.insertInto("pilot_grants").values({
      id: "grant-space-1",
      tenant_id: "person-1",
      issued_at: 1,
      consumed_group_id: "space-1",
      source,
    }),
    control.db.insertInto("entitlements").values({
      group_id: "space-1",
      grant_id: "grant-space-1",
      active: 1,
      activated_at: 1,
      source,
    }),
    control.db
      .insertInto("group_members")
      .values({ group_id: "space-1", tenant_id: "person-1", joined_at: 1 }),
  ]);
}

const ENTERPRISE = [
  "--plan",
  "enterprise",
  "--seats",
  "250",
  "--messages",
  "7000000",
];

test("an enterprise Space's seats and quota are changed in place by its id, printing one line that names no person, and a repeat changes nothing", async () => {
  await withDatabase(async (control, url, envFile) => {
    await seedSpace(control);
    const result = await grant([
      "--remote-env",
      envFile,
      "--group-id",
      "space-1",
      ...ENTERPRISE,
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      event: "grant_pilot.space_plan",
      kind: "changed",
      groupId: "space-1",
      plan: "enterprise",
      seats: 250,
      monthlyMessages: 7_000_000,
      members: 1,
      overSeats: 0,
    });
    for (const secret of [TOKEN, url, EMAIL, "person-1", "Space"])
      expect(result.output).not.toContain(secret);
    const entitlement = await control.db
      .selectFrom("entitlements")
      .select(["plan", "seats", "monthly_messages"])
      .where("group_id", "=", "space-1")
      .executeTakeFirstOrThrow();
    expect(entitlement).toEqual({
      plan: "enterprise",
      seats: 250,
      monthly_messages: 7_000_000,
    });
    const again = await grant([
      "--remote-env",
      envFile,
      "--group-id",
      "space-1",
      ...ENTERPRISE,
    ]);
    expect(JSON.parse(again.stdout)).toMatchObject({ kind: "unchanged" });
    // A move to a store plan takes the catalogue's terms.
    const team = await grant([
      "--remote-env",
      envFile,
      "--group-id",
      "space-1",
      "--plan",
      "team",
    ]);
    expect(JSON.parse(team.stdout)).toMatchObject({
      kind: "changed",
      plan: "team",
      seats: 10,
      monthlyMessages: 1_000_000,
    });
  });
});

test("a Space that is missing, or funded by a store subscription, is refused with exit 1 and nothing printed to stdout", async () => {
  await withDatabase(async (control, url, envFile) => {
    const missing = await grant([
      "--remote-env",
      envFile,
      "--group-id",
      "space-1",
      ...ENTERPRISE,
    ]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stdout).toBe("");
    expect(missing.stderr).toContain("no such Space");
    await seedSpace(control, "store");
    const store = await grant([
      "--remote-env",
      envFile,
      "--group-id",
      "space-1",
      ...ENTERPRISE,
    ]);
    expect(store.exitCode).toBe(1);
    expect(store.stdout).toBe("");
    expect(store.stderr).toContain("store subscription funds this Space");
    for (const secret of [TOKEN, url])
      expect(missing.output + store.output).not.toContain(secret);
    expect(
      (
        await control.db
          .selectFrom("entitlements")
          .select("plan")
          .where("group_id", "=", "space-1")
          .executeTakeFirstOrThrow()
      ).plan,
    ).toBe("company");
  });
});

test("a Space is never moved to a default plan: --group-id without --plan is a usage error", async () => {
  await withDatabase(async (control, url, envFile) => {
    await seedSpace(control);
    const result = await grant([
      "--remote-env",
      envFile,
      "--group-id",
      "space-1",
    ]);
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(
      "--plan is personal, team, company or enterprise",
    );
  });
});
