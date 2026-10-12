import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import { createUploadLockQueries } from "@server/common/control-db/queries/upload-locks";
import { createManualClock } from "./clock";
import { makeControlDb } from "./control-db-fixture";
import { seedGroupChats, seedGroupUsers } from "./groups-fixture";
import { sql } from "kysely";

type DeviceUser = { userId: string; email: string };

async function seedPaidDeviceChats(
  control: ControlDb,
  users: r<readonly DeviceUser[]>,
  chatKeys: readonly string[],
  now: number,
) {
  const groups = [
    { id: "device-group-owner", owner: users[0]!.userId },
    { id: "device-group-other", owner: users[2]!.userId },
  ];
  await control.withWriteRetry(
    () =>
      control.batch([
        sql`INSERT INTO groups (id, owner_tenant_id, status, name, created_at)
      VALUES (${groups[0]!.id}, ${groups[0]!.owner}, 'active', 'Synthetic paid device group', ${now}),
        (${groups[1]!.id}, ${groups[1]!.owner}, 'active', 'Synthetic other paid group', ${now})`,
        sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
      VALUES (${groups[0]!.id}, ${groups[0]!.owner}, 'owner', ${now}),
        (${groups[0]!.id}, ${users[1]!.userId}, 'member', ${now}),
        (${groups[1]!.id}, ${groups[1]!.owner}, 'owner', ${now})`,
        sql`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id)
      VALUES ('device-grant-owner', ${groups[0]!.owner}, ${now}, ${groups[0]!.id}),
        ('device-grant-other', ${groups[1]!.owner}, ${now}, ${groups[1]!.id})`,
        sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at)
      VALUES (${groups[0]!.id}, 'device-grant-owner', 1, ${now}),
        (${groups[1]!.id}, 'device-grant-other', 1, ${now})`,
        control.db.insertInto("group_assignments").values(
          groups.flatMap((group) =>
            chatKeys.map((chatKey) => ({
              id: `${group.id}-${chatKey}`,
              group_id: group.id,
              owner_tenant_id: group.owner,
              mode: "chat" as const,
              chat_key: chatKey,
              created_at: now,
            })),
          ),
        ),
      ]),
    new AbortController().signal,
  );
  return { groupId: groups[0]!.id, otherGroupId: groups[1]!.id };
}

export async function seedDevicesContext(
  control: ControlDb,
  now: number,
  options: r<{ chatCount?: number; sessionCount?: number }> = {},
) {
  const users = await seedGroupUsers(control, 3);
  const chatKeys = await seedGroupChats(
    control,
    users[0]!.userId,
    options.chatCount ?? 2,
  );
  await seedGroupChats(control, users[2]!.userId, options.chatCount ?? 2);
  const groups = await seedPaidDeviceChats(control, users, chatKeys, now);
  const sessions = users.map((user) =>
    Array.from({ length: options.sessionCount ?? 3 }, (_, index) => ({
      id: `device-session-${user.userId}-${index}`,
      userId: user.userId,
      token: `synthetic-device-session-${user.userId}-${index}`,
    })),
  );
  const rows = sessions.flat().map((session) => ({
    ...session,
    expiresAt: new Date(now + 60_000).toISOString(),
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    ipAddress: null,
    userAgent: null,
  }));
  if (rows.length > 0)
    await control.withWriteRetry(
      () => control.run(control.db.insertInto("session").values(rows)),
      new AbortController().signal,
    );
  return { users, chatKeys, sessions, ...groups };
}

export async function makeDevicesFixture() {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const clock = createManualClock(1000);
    const context = await seedDevicesContext(fixture.control, clock.now());
    return {
      ...fixture,
      ...context,
      clock,
      signal: new AbortController().signal,
      devices: createDeviceQueries(fixture.control, clock),
      locks: createUploadLockQueries(fixture.control, clock, { ttlMs: 100 }),
    };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}
