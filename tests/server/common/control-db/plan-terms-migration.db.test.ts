import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { rewindPlanTerms } from "../../../support/control-db-rewind";
import {
  DAY_MS,
  makeStoreFixture,
  snapshotOf,
} from "../../../support/store-billing-fixture";

// Migration 0025 gives the grants, entitlements and store subscriptions that exist the terms they had no columns
// for (BP-01, C134): store-funded ones the Personal plan of the one flat product, with the billing period their
// subscription's access implies; everything else, which ran without limits, the Company plan from the operator.
test("migration 0025 makes existing store rows Personal with a monthly period, and pilot rows Company from the operator", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { control, owner, store } = fixture;
    // A Space paid by a store subscription, a second subscription whose grant waits, and a pilot-granted Space.
    const paid = await fixture.subscribeAndCreate();
    const spare = fixture.users[1]!.userId;
    await store.apply(
      snapshotOf(spare, { storeRef: "waiting-1" }),
      { eventId: null, groupId: null },
      new AbortController().signal,
    );
    const pilot = await fixture.createGroup(2);
    // The database as 0024 left it: no terms anywhere.
    await rewindPlanTerms(control.db);
    // 0026 and 0027 run again too: rewinding 0025 puts the ledger back before them.
    expect(await migrateControlDb(control.db)).toBe(3);
    const end = 1000 + 30 * DAY_MS;
    const terms = (group: string) =>
      sql`SELECT plan, seats, monthly_messages AS messages, period_start AS start, period_end AS end, source
        FROM entitlements WHERE group_id = ${group}`.execute(control.db);
    expect((await terms(paid.groupId)).rows).toEqual([
      {
        plan: "personal",
        seats: 1,
        messages: 50_000,
        start: end - 30 * DAY_MS,
        end,
        source: "store",
      },
    ]);
    expect((await terms(pilot.groupId)).rows).toEqual([
      {
        plan: "company",
        seats: 100,
        messages: 5_000_000,
        start: null,
        end: null,
        source: "operator",
      },
    ]);
    const waiting =
      await sql`SELECT grants.plan, grants.source, grants.period_end AS end
      FROM pilot_grants AS grants WHERE grants.tenant_id = ${spare}`.execute(
        control.db,
      );
    expect(waiting.rows).toEqual([{ plan: "personal", source: "store", end }]);
    const subscriptions =
      await sql`SELECT plan, slot, seats, monthly_messages AS messages,
        period_start AS start, period_end AS end FROM store_subscriptions
      WHERE tenant_id = ${owner}`.execute(control.db);
    expect(subscriptions.rows).toEqual([
      {
        plan: "personal",
        slot: 1,
        seats: 1,
        messages: 50_000,
        start: end - 30 * DAY_MS,
        end,
      },
    ]);
  } finally {
    await fixture.cleanup();
  }
});
