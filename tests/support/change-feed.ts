import type { ControlDb } from "@server/common/control-db/client";
import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import { readChanges } from "@server/common/control-db/queries/changes";
import { makeGroupsFixture, seedGroupChats } from "./groups-fixture";

/** One page of a user's change feed, as `GET /v2/changes` reads it; `null` sends no cursor. */
export function feedOf(
  control: ControlDb,
  userId: string,
  after: number | null = 0,
  limit = 1000,
) {
  return readChanges(control, userId, {
    ...(after === null ? {} : { after }),
    limit,
  });
}

/** Every entry of a user's feed after `after`, oldest first. */
export async function entriesOf(control: ControlDb, userId: string, after = 0) {
  const page = await feedOf(control, userId, after);
  if (page.kind !== "changes") throw new Error(`Feed answered ${page.kind}`);
  return page.items;
}

/** A user's feed head: the position of its newest entry, swept or not. */
export async function headOf(control: ControlDb, userId: string) {
  const row = await control.db
    .selectFrom("change_feeds")
    .select("head_seq")
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return row?.head_seq ?? 0;
}

/** Each user's head, in the order given. */
export function headsOf(control: ControlDb, userIds: readonly string[]) {
  return Promise.all(userIds.map((userId) => headOf(control, userId)));
}

/**
 * A paid group whose owner (user 0) has `chats` registered chats, with users
 * 1 to `members` joined as members; the rest stay outside it.
 */
export async function makeFeedFixture(
  count: number,
  members: number,
  chats = 3,
) {
  const fixture = await makeGroupsFixture(count);
  try {
    const group = await fixture.createGroup();
    for (let index = 1; index <= members; index++)
      await fixture.join(group.groupId, index);
    const chatKeys = await seedGroupChats(
      fixture.control,
      fixture.users[0]!.userId,
      chats,
    );
    return {
      ...fixture,
      group,
      chatKeys,
      assignments: createAssignmentQueries(fixture.control, fixture.clock),
      userIds: fixture.users.map((user) => user.userId),
    };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}
