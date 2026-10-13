import {
  GroupMemoriesResult,
  InvalidMemoriesRequest,
  OwnerMemoriesResult,
  SharedAssignmentsResult,
} from "@common/contracts/http/memories";
import { parseResponse } from "@common/contracts/parse-response";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { type, type Type } from "arktype";
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  chatHistory,
  historyCitation,
  seedHistory,
} from "../../support/memory-history";
import { openFileTenants } from "../../support/owner-memories";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";
import { chatKeyOf, SYNTHETIC_CHAT } from "../../support/worker-device";

// Memory browsing over HTTP (P3-05): the group's owner (user 0) shares a chat
// of 200 memories, one replaced by a later one; user 1 is a member, user 2 is not.
const COUNT = 200;
const PAGE = 50;
const UNSHARED = "f".repeat(64);
const logger = createLogger({ service: "test", strict: true });

let api: Awaited<ReturnType<typeof startWorkerApi>>;
let sessions: Awaited<ReturnType<typeof api.session>>[];
let shared: ReturnType<typeof chatHistory>;

beforeAll(async () => {
  api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
  });
  shared = chatHistory("shared", api.chatKeys[0]!, COUNT);
  const tenants = await openFileTenants(api.tenantsRoot, EMBEDDING_DIMS);
  try {
    await tenants.write(api.users[0]!.userId, (_db, client) =>
      seedHistory(client, {
        memories: [...shared, ...chatHistory("unshared", UNSHARED, 20)],
        supersessions: [
          { oldMemoryId: shared[10]!.id, newMemoryId: shared[150]!.id },
        ],
        invalidations: [{ memoryId: shared[20]!.id, reason: "source_deleted" }],
      }),
    );
  } finally {
    await tenants.close();
  }
  sessions = await Promise.all([0, 1, 2].map((index) => api.session(index)));
}, 60_000);

afterAll(async () => {
  await api.cleanup();
});

async function get<S extends Type>(user: number, path: string, schema: S) {
  const response = await sessions[user]!(path);
  const body = parseResponse(schema, await response.json()) as unknown;
  if (body instanceof type.errors) throw new Error("Invalid memories response");
  return { status: response.status, body: body as S["infer"] };
}

const group = () => `/v2/groups/${api.groupId}`;
const cursorOf = (cursor: string | null) =>
  cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`;

/** The owner's assignments as `user` lists them. */
async function ownerAssignments(user: number) {
  const listed = await get(
    user,
    `${group()}/assignments?limit=100`,
    SharedAssignmentsResult,
  );
  if (listed.body.kind !== "assignments") throw new Error(listed.body.kind);
  return listed.body.items.filter(
    (item) => item.memberTenantId === api.users[0]!.userId,
  );
}

/** Every page of one assignment, `PAGE` at a time, as `user` reads them. */
async function browseAll(user: number, assignmentId: string) {
  const pages = [];
  let cursor: string | null = null;
  do {
    const page: { status: number; body: GroupMemoriesResult } = await get(
      user,
      `${group()}/assignments/${assignmentId}/memories?limit=${PAGE}${cursorOf(cursor)}`,
      GroupMemoriesResult,
    );
    if (page.body.kind !== "memories") throw new Error(page.body.kind);
    pages.push(page.body);
    cursor = page.body.next;
  } while (cursor !== null);
  return pages;
}

test("a member browses all 200 memories of another member's assigned chat in pages of 50, and sees the superseded one linked to its replacement", async () => {
  const assignments = await ownerAssignments(1);
  // The owner shares two chats; the unassigned one is never listed.
  expect(assignments).toHaveLength(2);
  const started = performance.now();
  const browsed = await Promise.all(
    assignments.map((item) => browseAll(1, item.assignmentId)),
  );
  const durationMs = Math.round(performance.now() - started);
  const pages = browsed.find((each) => each[0]!.items.length > 0)!;
  logger.info("memory.browse_latency", { count: COUNT, durationMs });
  expect(pages.map((page) => page.items.length)).toEqual([50, 50, 50, 50]);
  expect(new Set(pages.map((page) => page.accessEpoch)).size).toBe(1);
  const items = pages.flatMap((page) => page.items);
  expect(items.map((memory) => memory.id)).toEqual(
    shared.map((row) => row.id).reverse(),
  );
  // The other shared chat has no memories, and the unassigned chat's never appear.
  expect(browsed.flat().flatMap((page) => page.items)).toHaveLength(COUNT);
  const byId = new Map(items.map((memory) => [memory.id, memory]));
  const superseded = items.filter((memory) => memory.status === "superseded");
  expect(superseded).toEqual([
    expect.objectContaining({
      id: shared[10]!.id,
      supersededBy: [shared[150]!.id],
    }),
  ]);
  expect(byId.get(shared[150]!.id)?.status).toBe("active");
  expect(byId.get(shared[20]!.id)).toMatchObject({
    status: "invalidated",
    reasons: ["source_deleted"],
  });
  // Citations name the source message and its time only; no refs reach another member.
  const { sourceMessageId, sentAt } = historyCitation(shared[0]!);
  expect(byId.get(shared[0]!.id)).toEqual({
    id: shared[0]!.id,
    text: shared[0]!.content,
    sourceStartAt: shared[0]!.sourceStartAt,
    sourceEndAt: shared[0]!.sourceEndAt,
    recordedAt: shared[0]!.createdAt,
    status: "active",
    supersededBy: [],
    reasons: [],
    citations: [{ sourceMessageId, sentAt }],
  });
  // A non-member may neither list nor browse.
  expect(
    (await get(2, `${group()}/assignments`, SharedAssignmentsResult)).status,
  ).toBe(403);
  const forbidden = await get(
    2,
    `${group()}/assignments/${assignments[0]!.assignmentId}/memories`,
    GroupMemoriesResult,
  );
  expect(forbidden).toEqual({ status: 403, body: { kind: "not_authorized" } });
}, 60_000);

test("the owner browses their own chat newest first with refs and revisions; other chats stay out", async () => {
  const pages = [];
  let cursor: string | null = null;
  do {
    const page: { status: number; body: OwnerMemoriesResult } = await get(
      0,
      `/v2/memories?chatKey=${api.chatKeys[0]}&limit=${PAGE}${cursorOf(cursor)}`,
      OwnerMemoriesResult,
    );
    if (page.body.kind !== "memories") throw new Error(page.body.kind);
    pages.push(page.body);
    cursor = page.body.next;
  } while (cursor !== null);
  const items = pages.flatMap((page) => page.items);
  expect(items.map((memory) => memory.id)).toEqual(
    shared.map((row) => row.id).reverse(),
  );
  expect(items.at(-1)).toMatchObject({
    speakerRef: shared[0]!.speakerRef,
    subjectRef: null,
    citations: [historyCitation(shared[0]!)],
  });
  const unshared = await get(
    0,
    `/v2/memories?chatKey=${UNSHARED}&limit=100`,
    OwnerMemoriesResult,
  );
  // An owner reads every chat of their own, shared or not.
  expect(unshared.body).toMatchObject({ kind: "memories", next: null });
  if (unshared.body.kind !== "memories") throw new Error("Expected memories");
  expect(unshared.body.items).toHaveLength(20);
  // The member's own tenant holds none of the owner's memories.
  const other = await get(
    1,
    `/v2/memories?chatKey=${api.chatKeys[0]}`,
    OwnerMemoriesResult,
  );
  expect(other.body).toEqual({ kind: "memories", items: [], next: null });
  // A user whose memory database is not ready yet has no memories; nothing opens it.
  await api.control.db
    .updateTable("tenants")
    .set({ state: "pending" })
    .where("user_id", "=", api.users[2]!.userId)
    .execute();
  expect(
    await get(2, `/v2/memories?chatKey=${UNSHARED}`, OwnerMemoriesResult),
  ).toEqual({ status: 200, body: { kind: "memories", items: [], next: null } });
  for (const query of ["", "?chatKey=xyz", `?chatKey=${UNSHARED}&cursor=bad`])
    expect(
      await get(0, `/v2/memories${query}`, InvalidMemoriesRequest),
    ).toEqual({ status: 400, body: { kind: "invalid_request" } });
});

test("an access change while paging answers access_changed and the client restarts; an unassigned chat disappears; a removed member gets 403", async () => {
  const assignments = await ownerAssignments(1);
  const pages = await Promise.all(
    assignments.map((item) => browseAll(1, item.assignmentId)),
  );
  const index = pages.findIndex((each) => each[0]!.items.length > 0);
  const { assignmentId } = assignments[index]!;
  const first = pages[index]![0]!;
  const path = `${group()}/assignments/${assignmentId}/memories?limit=${PAGE}`;
  const unassign = async (chatKey: string) => {
    const response = await sessions[0]!(
      `${group()}/assignments/${chatKey}`,
      {},
      "DELETE",
    );
    expect(response.status).toBe(200);
  };
  // The owner stops sharing its other chat: the group's access epoch moves.
  await unassign(chatKeyOf(SYNTHETIC_CHAT));
  expect(
    await get(1, `${path}${cursorOf(first.next)}`, GroupMemoriesResult),
  ).toEqual({ status: 409, body: { kind: "access_changed" } });
  const restarted = await browseAll(1, assignmentId);
  expect(restarted.flatMap((page) => page.items)).toHaveLength(COUNT);
  expect(restarted[0]!.accessEpoch).toBe(first.accessEpoch + 1);
  // Once the chat itself is unassigned, its memories are gone from the group.
  await unassign(api.chatKeys[0]!);
  expect(await get(1, path, GroupMemoriesResult)).toEqual({
    status: 404,
    body: { kind: "not_found" },
  });
  expect(await ownerAssignments(1)).toEqual([]);
  const removed = await sessions[0]!(
    `${group()}/members/${api.users[1]!.userId}`,
    {},
    "DELETE",
  );
  expect(removed.status).toBe(200);
  for (const target of [`${group()}/assignments`, path])
    expect((await sessions[1]!(target)).status).toBe(403);
});
