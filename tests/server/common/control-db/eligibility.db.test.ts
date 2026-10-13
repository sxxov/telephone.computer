import { migrateControlDb } from "@server/common/control-db/migrate";
import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { createManualClock } from "../../../support/clock";
import { makeControlDb } from "../../../support/control-db-fixture";
import {
  searchChatKey,
  seedActiveGroup,
  seedGroupOwners,
} from "../../../support/group-search-fixture";

const GROUP = "search-group";
const ACTOR = "actor";
const signal = new AbortController().signal;

/** A group whose actor assigned chat 0 of 2; owner-1 by Select All; owner-2 chat 0 of 3, then chat 2. */
async function seeded() {
  const fixture = await makeControlDb();
  await migrateControlDb(fixture.control.db);
  await seedActiveGroup(fixture.control, GROUP, ACTOR, 1000);
  await seedGroupOwners(
    fixture.control,
    GROUP,
    [
      {
        tenantId: ACTOR,
        assigned: [searchChatKey(0, 0)],
        unassigned: [searchChatKey(0, 1)],
      },
      {
        tenantId: "owner-1",
        assigned: [searchChatKey(1, 0), searchChatKey(1, 1)],
        unassigned: [],
        selectAll: true,
      },
      {
        tenantId: "owner-2",
        assigned: [searchChatKey(2, 0), searchChatKey(2, 2)],
        unassigned: [searchChatKey(2, 1)],
      },
    ],
    1000,
  );
  const run = (query: ReturnType<typeof sql>) =>
    fixture.control.withWriteRetry(() => fixture.control.run(query), signal);
  return {
    ...fixture,
    run,
    eligibility: createEligibilityQueries(fixture.control, {
      requiredSchemaVersion: 1,
    }),
  };
}

const everyone = [
  { tenantId: ACTOR, chatKeys: [searchChatKey(0, 0)] },
  { tenantId: "owner-1", chatKeys: [searchChatKey(1, 0), searchChatKey(1, 1)] },
  { tenantId: "owner-2", chatKeys: [searchChatKey(2, 0), searchChatKey(2, 2)] },
];

test("eligible pairs are each member's assigned chats; Select All covers every registered chat, later ones too", async () => {
  const fixture = await seeded();
  try {
    expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toEqual({
      accessEpoch: 0,
      owners: everyone,
    });
    // A chat owner-1 registers later joins through Select All; an explicit row for a Select All chat is not doubled.
    await fixture.run(
      sql`INSERT INTO chats (id, owner_tenant_id, chat_key, network, account_id, conversation_id)
        VALUES ('later', 'owner-1', ${searchChatKey(1, 2)}, 'whatsapp', 'owner-1-account', 'later')`,
    );
    await fixture.run(
      sql`INSERT INTO group_assignments (id, group_id, owner_tenant_id, mode, chat_key, created_at)
        VALUES ('explicit', ${GROUP}, 'owner-1', 'chat', ${searchChatKey(1, 0)}, 1000)`,
    );
    const owner1 = (await fixture.eligibility.eligible(GROUP, "owner-1"))
      ?.owners[1];
    expect(owner1).toEqual({
      tenantId: "owner-1",
      chatKeys: [searchChatKey(1, 0), searchChatKey(1, 1), searchChatKey(1, 2)],
    });
    expect(await fixture.eligibility.accessEpoch(GROUP, ACTOR)).toBe(0);
  } finally {
    await fixture.cleanup();
  }
});

test("only an active, entitled group's members may search it", async () => {
  const fixture = await seeded();
  try {
    expect(await fixture.eligibility.eligible(GROUP, "stranger")).toBeNull();
    expect(await fixture.eligibility.eligible("another", ACTOR)).toBeNull();
    for (const status of ["provisioning", "paused", "expired"]) {
      await fixture.run(sql`UPDATE groups SET status = ${status}`);
      expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toBeNull();
      expect(await fixture.eligibility.accessEpoch(GROUP, ACTOR)).toBeNull();
    }
    await fixture.run(sql`UPDATE groups SET status = 'active'`);
    await fixture.run(sql`UPDATE entitlements SET active = 0`);
    expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toBeNull();
    await fixture.run(sql`DELETE FROM entitlements`);
    expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toBeNull();
    expect(await fixture.eligibility.accessEpoch(GROUP, ACTOR)).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("an owner that left the group or whose tenant is not ready shares nothing", async () => {
  const fixture = await seeded();
  try {
    // owner-2 left: its assignment rows stay, but it is no longer a member.
    await fixture.run(
      sql`DELETE FROM group_members WHERE tenant_id = 'owner-2'`,
    );
    expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toEqual({
      accessEpoch: 0,
      owners: everyone.slice(0, 2),
    });
    for (const [state, version] of [
      ["pending", 1],
      ["failed", 1],
      ["ready", 0],
    ] as const) {
      await fixture.run(
        sql`UPDATE tenants SET state = ${state}, schema_version = ${version}
          WHERE user_id = 'owner-1'`,
      );
      expect(
        (await fixture.eligibility.eligible(GROUP, ACTOR))?.owners,
      ).toEqual(everyone.slice(0, 1));
    }
    // An actor who left may no longer search, even with its tenant ready.
    await fixture.run(
      sql`DELETE FROM group_members WHERE tenant_id = ${ACTOR}`,
    );
    expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toBeNull();
    expect(await fixture.eligibility.accessEpoch(GROUP, ACTOR)).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("an unassigned chat is never eligible, and unassigning one moves the access epoch", async () => {
  const fixture = await seeded();
  try {
    const assignments = createAssignmentQueries(
      fixture.control,
      createManualClock(2000),
    );
    expect(
      await assignments.unassignChat(
        "owner-2",
        GROUP,
        searchChatKey(2, 2),
        signal,
      ),
    ).toEqual({ kind: "changed", accessEpoch: 1 });
    // Deselecting a Select All chat keeps the rest as explicit rows.
    expect(
      await assignments.unassignChat(
        "owner-1",
        GROUP,
        searchChatKey(1, 0),
        signal,
      ),
    ).toEqual({ kind: "changed", accessEpoch: 2 });
    expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toEqual({
      accessEpoch: 2,
      owners: [
        everyone[0]!,
        { tenantId: "owner-1", chatKeys: [searchChatKey(1, 1)] },
        { tenantId: "owner-2", chatKeys: [searchChatKey(2, 0)] },
      ],
    });
    expect(await fixture.eligibility.accessEpoch(GROUP, ACTOR)).toBe(2);
    // With nothing assigned, the actor may still search and finds no owner.
    await fixture.run(sql`DELETE FROM group_assignments`);
    expect(await fixture.eligibility.eligible(GROUP, ACTOR)).toEqual({
      accessEpoch: 2,
      owners: [],
    });
  } finally {
    await fixture.cleanup();
  }
});
