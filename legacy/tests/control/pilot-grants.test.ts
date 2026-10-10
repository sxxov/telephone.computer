import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";

import { GroupService } from "../../packages/control/src/groups.js";
import { issuePilotCreationGrant } from "../../packages/control/src/pilot-grants.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  databases.length = 0;
  directories.length = 0;
});

async function openFixture(): Promise<{
  db: Kysely<ControlSchema>;
  directory: string;
}> {
  const directory = await makeTempDir("telephone-pilot-grants-");
  directories.push(directory);
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  databases.push(db);
  await migrateControl(db);
  return { db, directory };
}

async function addUser(
  db: r<Kysely<ControlSchema>>,
  userId: string,
  emailVerified: boolean,
): Promise<void> {
  const now = new Date().toISOString();
  await sql`INSERT INTO "user"
    (id, name, email, "emailVerified", image, "createdAt", "updatedAt")
    VALUES (${userId}, ${`Synthetic ${userId}`}, ${`${userId}@example.test`},
      ${emailVerified ? 1 : 0}, NULL, ${now}, ${now})`.execute(db);
}

async function readGrant(
  db: r<Kysely<ControlSchema>>,
  id: string,
): Promise<{
  id: string;
  tenant_id: string;
  issued_at: string;
  consumed_group_id: string | null;
}> {
  return db
    .selectFrom("pilot_creation_grants")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
}

test("grant requires an existing verified user and does not bootstrap a tenant", async () => {
  const { db } = await openFixture();
  await addUser(db, "unverified-user", false);
  await db
    .insertInto("pilot_creation_grants")
    .values({
      id: "orphan-grant",
      tenant_id: "missing-user",
      issued_at: "2026-09-29T00:00:00.000Z",
      consumed_group_id: null,
    })
    .execute();

  expect(
    await issuePilotCreationGrant(db, "missing-user", "orphan-grant"),
  ).toEqual({ kind: "account_ineligible" });
  expect(
    await issuePilotCreationGrant(db, "unverified-user", "grant-unverified"),
  ).toEqual({ kind: "account_ineligible" });
  expect(await readGrant(db, "orphan-grant")).toEqual({
    id: "orphan-grant",
    tenant_id: "missing-user",
    issued_at: "2026-09-29T00:00:00.000Z",
    consumed_group_id: null,
  });
  expect(
    await issuePilotCreationGrant(db, "missing-user", "grant-missing"),
  ).toEqual({ kind: "account_ineligible" });
  expect(
    await db
      .selectFrom("pilot_creation_grants")
      .select("id")
      .where("id", "=", "grant-missing")
      .execute(),
  ).toEqual([]);

  await addUser(db, "verified-user", true);
  expect(await issuePilotCreationGrant(db, "verified-user", "grant-a")).toEqual(
    { kind: "issued" },
  );
  expect(
    await db
      .selectFrom("tenants")
      .selectAll()
      .where("tenant_id", "=", "verified-user")
      .execute(),
  ).toEqual([]);
  const grant = await readGrant(db, "grant-a");
  expect(grant.tenant_id).toBe("verified-user");
  expect(Number.isNaN(Date.parse(grant.issued_at))).toBe(false);
  expect(grant.consumed_group_id).toBeNull();
});

test("same-ID replay preserves grant timestamp and consumed group while conflicts stay scoped", async () => {
  const { db } = await openFixture();
  await addUser(db, "owner-a", true);
  await addUser(db, "owner-b", true);

  expect(await issuePilotCreationGrant(db, "owner-a", "grant-a")).toEqual({
    kind: "issued",
  });
  const issued = await readGrant(db, "grant-a");
  expect(await issuePilotCreationGrant(db, "owner-a", "grant-a")).toEqual({
    kind: "existing",
  });
  expect(await readGrant(db, "grant-a")).toEqual(issued);
  expect(await issuePilotCreationGrant(db, "owner-b", "grant-a")).toEqual({
    kind: "grant_conflict",
  });

  await db
    .insertInto("paid_groups")
    .values({
      id: "consumed-group",
      status: "provisioning",
      name: "Synthetic group",
      owner_tenant_id: "owner-a",
      access_revision: 0,
      created_at: "2026-09-29T00:00:00.000Z",
    })
    .execute();
  await db
    .updateTable("pilot_creation_grants")
    .set({ consumed_group_id: "consumed-group" })
    .where("id", "=", "grant-a")
    .execute();
  const consumed = await readGrant(db, "grant-a");
  expect(await issuePilotCreationGrant(db, "owner-a", "grant-a")).toEqual({
    kind: "existing",
  });
  expect(await readGrant(db, "grant-a")).toEqual(consumed);
});

test("concurrent same-ID grant calls on separate DB handles issue one row", async () => {
  const { db, directory } = await openFixture();
  await addUser(db, "owner-a", true);

  const resultPaths = [
    join(directory, "first-result.json"),
    join(directory, "second-result.json"),
  ];
  const startAt = Date.now() + 1_000;
  const controlModule = new URL(
    "../../packages/storage/src/control.ts",
    import.meta.url,
  ).href;
  const grantModule = new URL(
    "../../packages/control/src/pilot-grants.ts",
    import.meta.url,
  ).href;
  const databaseUrl = `file:${join(directory, "control.db")}`;
  const children = await Promise.all(
    resultPaths.map(async (resultPath: r<string>, index: number) => {
      if (index > 0) await Bun.sleep(200);
      return Bun.spawn(
        [
          process.execPath,
          "--eval",
          `import { openControlDatabase } from ${JSON.stringify(controlModule)};
         import { issuePilotCreationGrant } from ${JSON.stringify(grantModule)};
         try {
           const db = await openControlDatabase(${JSON.stringify(databaseUrl)});
           try {
             while (Date.now() < ${startAt}) await Bun.sleep(5);
             const result = await issuePilotCreationGrant(db, "owner-a", "grant-race");
             await Bun.write(${JSON.stringify(resultPath)}, JSON.stringify(result));
           } finally {
             await db.destroy();
           }
          } catch (error) {
            await Bun.write(${JSON.stringify(resultPath)}, JSON.stringify({
              kind: "error",
              message: error instanceof Error ? error.message : String(error),
              code: error instanceof Error && "code" in error ? error.code : null,
            }));
            process.exitCode = 1;
         }`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
    }),
  );
  const exits = await Promise.all(
    children.map(async (child: r<(typeof children)[number]>) => {
      const [exit, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { exit, stdout, stderr };
    }),
  );
  const results = resultPaths.map((resultPath: r<string>) =>
    existsSync(resultPath) ? readFileSync(resultPath, "utf8") : "missing",
  );
  expect(results.sort()).toEqual(['{"kind":"existing"}', '{"kind":"issued"}']);
  expect(exits).toEqual([
    { exit: 0, stdout: "", stderr: "" },
    { exit: 0, stdout: "", stderr: "" },
  ]);
  expect(
    await db
      .selectFrom("pilot_creation_grants")
      .select("id")
      .where("id", "=", "grant-race")
      .execute(),
  ).toEqual([{ id: "grant-race" }]);
});

test("distinct operator grants fund distinct new groups through GroupService", async () => {
  const { db } = await openFixture();
  const groups = new GroupService(db);
  await addUser(db, "owner-a", true);

  expect(await issuePilotCreationGrant(db, "owner-a", "grant-one")).toEqual({
    kind: "issued",
  });
  expect(await issuePilotCreationGrant(db, "owner-a", "grant-two")).toEqual({
    kind: "issued",
  });
  const first = await groups.createPaidGroup("owner-a", {
    operationId: "create-one",
    name: "First synthetic group",
  });
  const second = await groups.createPaidGroup("owner-a", {
    operationId: "create-two",
    name: "Second synthetic group",
  });
  expect(first.kind).toBe("created");
  expect(second.kind).toBe("created");

  const grants = await db
    .selectFrom("pilot_creation_grants")
    .select(["id", "tenant_id", "consumed_group_id"])
    .orderBy("id")
    .execute();
  expect(grants).toHaveLength(2);
  expect(grants.map((grant: r<(typeof grants)[number]>) => grant.id)).toEqual([
    "grant-one",
    "grant-two",
  ]);
  expect(
    grants.every(
      (grant: r<(typeof grants)[number]>) =>
        grant.tenant_id === "owner-a" && grant.consumed_group_id !== null,
    ),
  ).toBe(true);
  expect(grants[0]?.consumed_group_id).not.toBe(grants[1]?.consumed_group_id);
});
