import { Database } from "bun:sqlite";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { fileURLToPath } from "node:url";
import { grantPilot } from "../../scripts/owner-run/grant";
import { spentMicros } from "../../scripts/owner-run/spend";
import { makeControlDb, seedControlDb } from "../support/control-db-fixture";

type Control = Awaited<ReturnType<typeof makeControlDb>>["control"];

/**
 * A migrated control DB, and the owner-run scripts' own connection to its file (they open it with bun:sqlite,
 * beside the API's libSQL client).
 */
async function withControlDb(
  body: (scripts: Database, control: Control) => Promise<void>,
) {
  const fixture = await makeControlDb();
  const scripts = new Database(fileURLToPath(fixture.url));
  scripts.run("PRAGMA busy_timeout = 5000");
  try {
    await migrateControlDb(fixture.control.db);
    await body(scripts, fixture.control);
  } finally {
    scripts.close();
    await fixture.cleanup();
  }
}

function usage(
  job: string,
  task: string,
  row: r<{ cost: number | null; known: 0 | 1; reserved: number }>,
) {
  return sql`INSERT INTO usage_ledger (job_id, task, model, cost_micros, usage_known, reserved_cost_micros, attempt, created_at)
    VALUES (${job}, ${task}, 'gpt-6-luna', ${row.cost}, ${row.known}, ${row.reserved}, 1, 1)`;
}

test("spend is zero for an empty ledger", async () => {
  await withControlDb(async (scripts) => {
    expect(spentMicros(scripts)).toBe(0);
  });
});

test("spend is the recorded cost, plus the reserved cost of a call whose usage is unknown", async () => {
  await withControlDb(async (scripts, control) => {
    const seed = (statement: ReturnType<typeof sql>) => control.run(statement);
    await seed(
      usage("job-1", "extract_window", {
        cost: 1_500_000,
        known: 1,
        reserved: 900_000,
      }),
    );
    await seed(
      usage("job-1", "replyability", { cost: 250_000, known: 1, reserved: 0 }),
    );
    // Billed for all we know: the reserved cost counts, with whatever cost was recorded.
    await seed(
      usage("job-2", "embed_backfill", {
        cost: 0,
        known: 0,
        reserved: 400_000,
      }),
    );
    await seed(
      usage("job-3", "suggest", { cost: 100_000, known: 0, reserved: 300_000 }),
    );
    await seed(
      usage("job-4", "refine", { cost: null, known: 0, reserved: 50_000 }),
    );
    // A known row's reservation is a bound, not spend.
    expect(spentMicros(scripts)).toBe(
      1_500_000 + 250_000 + 400_000 + (100_000 + 300_000) + 50_000,
    );
  });
});

test("a later reading sees the rows the API committed in between", async () => {
  await withControlDb(async (scripts, control) => {
    const seed = (statement: ReturnType<typeof sql>) => control.run(statement);
    await seed(
      usage("job-1", "extract_window", {
        cost: 7_000_000,
        known: 1,
        reserved: 0,
      }),
    );
    expect(spentMicros(scripts)).toBe(7_000_000);
    await seed(
      usage("job-1", "suggest", { cost: 3_100_000, known: 1, reserved: 0 }),
    );
    expect(spentMicros(scripts)).toBe(10_100_000);
  });
});

async function seedPeople(control: Control) {
  for (const [id, email] of [
    ["person-1", "Person.One@Example.test"],
    ["person-2", "person.two@example.test"],
  ] as const)
    await control.run(
      sql`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
        VALUES (${id}, ${id}, ${email}, 1, '2026-10-17', '2026-10-17')`,
    );
}

/** What a grant gives when no plan is named: the most generous store plan. */
const COMPANY = {
  plan: "company",
  seats: 100,
  monthlyMessages: 5_000_000,
} as const;

function grants(scripts: Database, tenant: string) {
  return scripts
    .query(
      "SELECT consumed_group_id AS used FROM pilot_grants WHERE tenant_id = ?",
    )
    .all(tenant) as { used: string | null }[];
}

test("a grant by email, in any case, adds unused grants for that person only", async () => {
  await withControlDb(async (scripts, control) => {
    await seedPeople(control);
    const result = await grantPilot(
      control,
      { by: "email", email: "PERSON.one@example.TEST" },
      2,
      COMPANY,
      1_000,
    );
    expect(result).toEqual({
      kind: "granted",
      userId: "person-1",
      plan: "company",
      granted: 2,
      available: 2,
    });
    expect(grants(scripts, "person-1")).toEqual([
      { used: null },
      { used: null },
    ]);
    expect(grants(scripts, "person-2")).toEqual([]);
    const issued = scripts
      .query("SELECT DISTINCT issued_at AS at FROM pilot_grants")
      .all();
    expect(issued).toEqual([{ at: 1_000 }]);
  });
});

test("a grant by user id counts the person's unused grants, and each run adds new ones", async () => {
  await withControlDb(async (scripts, control) => {
    // The fixture's owner-1 already holds one unused grant.
    await seedControlDb(control);
    const grant = (now: number) =>
      grantPilot(control, { by: "id", userId: "owner-1" }, 1, COMPANY, now);
    expect(await grant(2_000)).toMatchObject({ kind: "granted", available: 2 });
    expect(await grant(3_000)).toMatchObject({ kind: "granted", available: 3 });
    expect(
      new Set(
        (
          scripts.query("SELECT id FROM pilot_grants").all() as { id: string }[]
        ).map((row) => row.id),
      ).size,
    ).toBe(3);
  });
});

test("a person who has not signed in gets nothing", async () => {
  await withControlDb(async (scripts, control) => {
    await seedPeople(control);
    expect(
      await grantPilot(
        control,
        { by: "email", email: "nobody@example.test" },
        1,
        COMPANY,
        1,
      ),
    ).toEqual({ kind: "no_user" });
    expect(
      await grantPilot(control, { by: "id", userId: "nobody" }, 1, COMPANY, 1),
    ).toEqual({
      kind: "no_user",
    });
    expect(
      scripts.query("SELECT COUNT(*) AS n FROM pilot_grants").get(),
    ).toEqual({
      n: 0,
    });
  });
});

test("a grant carries its plan's terms as the operator's funding, with no store period", async () => {
  await withControlDb(async (scripts, control) => {
    await seedPeople(control);
    const terms = (tenant: string) =>
      scripts
        .query(
          `SELECT plan, seats, monthly_messages AS messages, period_start AS start, period_end AS end, source
          FROM pilot_grants WHERE tenant_id = ?`,
        )
        .all(tenant);
    await grantPilot(
      control,
      { by: "id", userId: "person-1" },
      1,
      { plan: "team", seats: 10, monthlyMessages: 1_000_000 },
      1_000,
    );
    await grantPilot(
      control,
      { by: "id", userId: "person-2" },
      1,
      { plan: "enterprise", seats: 250, monthlyMessages: 7_000_000 },
      1_000,
    );
    expect(terms("person-1")).toEqual([
      {
        plan: "team",
        seats: 10,
        messages: 1_000_000,
        start: null,
        end: null,
        source: "operator",
      },
    ]);
    expect(terms("person-2")).toEqual([
      {
        plan: "enterprise",
        seats: 250,
        messages: 7_000_000,
        start: null,
        end: null,
        source: "operator",
      },
    ]);
  });
});
