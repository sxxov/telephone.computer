import { ChangesResult } from "@common/contracts/http/changes";
import {
  DeleteGroupResult,
  ListGroupsResult,
  ListMembersResult,
} from "@common/contracts/http/groups";
import {
  OwnerMemoriesResult,
  SharedAssignmentsResult,
} from "@common/contracts/http/memories";
import { parseResponse } from "@common/contracts/parse-response";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { type, type Type } from "arktype";
import { expect, test } from "bun:test";
import type { ControlDb } from "@server/common/control-db/client";
import { sql } from "kysely";
import { chatHistory, seedHistory } from "../../support/memory-history";
import { openFileTenants } from "../../support/owner-memories";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";

// Group deletion through the real API (P3-14): the seeded paid group (owner user 0, member user 1)
// grows to 50 members; the owner deletes it, every member's feed and group reads reflect it at once,
// the reaper disposes of its rows, and the owner's memories survive.
const MEMBERS = 50;
const MEMORIES = 120;

type Api = Awaited<ReturnType<typeof startWorkerApi>>;
type Session = Awaited<ReturnType<Api["session"]>>;

async function answer<S extends Type>(
  response: Response,
  schema: S,
  status: number,
): Promise<S["infer"]> {
  expect(response.status).toBe(status);
  const body = parseResponse(schema, await response.json()) as unknown;
  if (body instanceof type.errors) throw new Error("Invalid group response");
  return body as S["infer"];
}

async function cursorOf(session: Session) {
  const start = await answer(await session("/v2/changes"), ChangesResult, 200);
  if (start.kind !== "reset") throw new Error(start.kind);
  return start.cursor;
}

async function ownerMemoryCount(session: Session, chatKey: string) {
  const page = await answer(
    await session(`/v2/memories?chatKey=${chatKey}&limit=100`),
    OwnerMemoriesResult,
    200,
  );
  if (page.kind !== "memories") throw new Error(page.kind);
  let count = page.items.length;
  let next = page.next;
  while (next !== null) {
    const more = await answer(
      await session(
        `/v2/memories?chatKey=${chatKey}&limit=100&cursor=${encodeURIComponent(next)}`,
      ),
      OwnerMemoriesResult,
      200,
    );
    if (more.kind !== "memories") throw new Error(more.kind);
    count += more.items.length;
    next = more.next;
  }
  return count;
}

/** The deleted group's remaining rows, and whether disposal has finished it. */
async function remaining(control: ControlDb, groupId: string) {
  const result = await sql<{
    rows: number;
    disposed: number | null;
  }>`SELECT (SELECT count(*) FROM group_members WHERE group_id = ${groupId})
      + (SELECT count(*) FROM group_assignments WHERE group_id = ${groupId})
      + (SELECT count(*) FROM suggestion_cache WHERE group_id = ${groupId}) AS rows,
    (SELECT disposed_at FROM groups WHERE id = ${groupId}) AS disposed`.execute(
    control.db,
  );
  return result.rows[0]!;
}

/** The owner's memories of the shared chat, and members beyond the two signed-in users. */
async function seed(
  control: ControlDb,
  tenantsRoot: string,
  shared: r<{ ownerId: string; chatKey: string; groupId: string }>,
) {
  const tenants = await openFileTenants(tenantsRoot, EMBEDDING_DIMS);
  try {
    await tenants.write(shared.ownerId, (_db, client) =>
      seedHistory(client, {
        memories: chatHistory("kept", shared.chatKey, MEMORIES),
        supersessions: [],
        invalidations: [],
      }),
    );
  } finally {
    await tenants.close();
  }
  await control.run(
    control.db.insertInto("group_members").values(
      Array.from({ length: MEMBERS - 2 }, (_, index) => ({
        group_id: shared.groupId,
        tenant_id: `synthetic-member-${index}`,
        role: "member" as const,
        joined_at: 1000,
      })),
    ),
  );
}

test("the owner deletes a 50-member group: members' feeds and reads reflect it, the reaper disposes of it, owner memories survive", async () => {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
  });
  try {
    await seed(api.control, api.tenantsRoot, {
      ownerId: api.users[0]!.userId,
      chatKey: api.chatKeys[0]!,
      groupId: api.groupId,
    });
    const [owner, member] = await Promise.all([api.session(0), api.session(1)]);
    const group = `/v2/groups/${api.groupId}`;
    const shared = await answer(
      await member(`${group}/assignments`),
      SharedAssignmentsResult,
      200,
    );
    expect(shared.kind).toBe("assignments");
    expect(await ownerMemoryCount(owner, api.chatKeys[0]!)).toBe(MEMORIES);
    const [ownerCursor, memberCursor] = await Promise.all([
      cursorOf(owner),
      cursorOf(member),
    ]);
    expect(
      await answer(
        await member(group, undefined, "DELETE"),
        DeleteGroupResult,
        403,
      ),
    ).toEqual({ kind: "not_authorized" });
    expect(
      await answer(
        await owner(group, undefined, "DELETE"),
        DeleteGroupResult,
        200,
      ),
    ).toEqual({ kind: "deleted" });
    // Every former member's feed names the group's members and chats; the owner's too.
    for (const [session, cursor] of [
      [member, memberCursor],
      [owner, ownerCursor],
    ] as const)
      expect(
        await answer(
          await session(`/v2/changes?after=${cursor}`),
          ChangesResult,
          200,
        ),
      ).toMatchObject({
        kind: "changes",
        items: [
          { kind: "group_members", groupId: api.groupId },
          { kind: "group_chats", groupId: api.groupId },
        ],
      });
    const written = await api.control.db
      .selectFrom("change_entries")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .where("subject_id", "=", api.groupId)
      .executeTakeFirstOrThrow();
    expect(written.count).toBe(2 * MEMBERS);
    // Group reads answer as if the member had never joined.
    const listed = await answer(
      await member("/v2/groups"),
      ListGroupsResult,
      200,
    );
    expect(listed.items.map((item) => item.groupId)).not.toContain(api.groupId);
    expect(
      await answer(
        await member(`${group}/assignments`),
        SharedAssignmentsResult,
        403,
      ),
    ).toEqual({ kind: "not_authorized" });
    expect(
      await answer(await member(`${group}/members`), ListMembersResult, 403),
    ).toEqual({ kind: "not_authorized" });
    expect(
      await answer(
        await owner(group, undefined, "DELETE"),
        DeleteGroupResult,
        200,
      ),
    ).toEqual({ kind: "existing" });
    // The reaper disposes of the group's rows in bounded batches; the owner's memories stay.
    await api.until(
      async () => (await remaining(api.control, api.groupId)).disposed !== null,
    );
    expect((await remaining(api.control, api.groupId)).rows).toBe(0);
    // Only content-free receipts stay: the typed name is gone, the ids and times are kept.
    expect(
      await api.control.db
        .selectFrom("groups")
        .select(["id", "name", "created_at"])
        .where("id", "=", api.groupId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ id: api.groupId, name: "(deleted)", created_at: 1000 });
    const disposed = api.lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.event === "group.disposed");
    expect(disposed).toEqual([
      expect.objectContaining({ groupId: api.groupId }),
    ]);
    expect(await ownerMemoryCount(owner, api.chatKeys[0]!)).toBe(MEMORIES);
    const other = await api.control.db
      .selectFrom("group_assignments")
      .select("id")
      .where("group_id", "=", api.otherGroupId)
      .execute();
    expect(other.length).toBeGreaterThan(0);
  } finally {
    await api.cleanup();
  }
}, 60_000);
