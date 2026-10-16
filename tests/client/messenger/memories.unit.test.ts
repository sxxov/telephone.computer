import { afterEach, expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { groupMemoriesQuery } from "../../../packages/client/messenger/src/features/memories/queries";
import {
  assignmentList,
  memoryList,
  type MemoryRow,
} from "../../../packages/client/messenger/src/features/memories/history";
import {
  readAssignments,
  readOwnerMemories,
  searchMemories,
  type MemoryPage,
} from "../../../packages/client/messenger/src/features/memories/requests";
import { scriptedClient } from "./api.support";
import { idle, queryHarness, until, type Result } from "./query.support";

// The memory browser (P3-05, C31): owner and group memories with their
// history, a page at a time, starting again when access changes mid-paging.

const GROUP = "group-a";
const ASSIGNMENT = "assignment-1";
const CHAT_KEY = "c".repeat(64);
const harness = queryHarness();
afterEach(() => harness.reset());

function memory(
  id: string,
  minute: number,
  history: r<Record<string, unknown>> = {},
) {
  const at = new Date(Date.UTC(2026, 9, 1, 0, minute)).toISOString();
  return {
    id,
    text: `Remembered ${id}`,
    sourceStartAt: at,
    sourceEndAt: at,
    recordedAt: 1_000 + minute,
    status: "active",
    supersededBy: [],
    reasons: [],
    citations: [{ sourceMessageId: `message-${id}`, sentAt: at }],
    ...history,
  };
}

function cursor(epoch: number, id: string) {
  return `${String(epoch)}.2026-10-01T00:00:00.000Z.1000.${id}`;
}

function page(epoch: number, items: readonly unknown[], next: string | null) {
  return Response.json({ kind: "memories", accessEpoch: epoch, items, next });
}

test("paging a group's memories restarts from the first page when access changes, and links each history", async () => {
  // The member removed a chat while the browser paged: the second page answers
  // access_changed; after the restart every page is read under epoch 8.
  const answers = [
    () => page(7, [memory("m4", 4)], cursor(7, "m4")),
    () => Response.json({ kind: "access_changed" }, { status: 409 }),
    () =>
      page(
        8,
        [
          memory("m3", 3),
          memory("m2", 2, { status: "superseded", supersededBy: ["m3"] }),
        ],
        cursor(8, "m2"),
      ),
    () =>
      page(
        8,
        [
          memory("m1", 1, {
            status: "invalidated",
            reasons: ["source_deleted", "source_edited"],
          }),
          memory("m0", 0, { status: "superseded", supersededBy: ["m9"] }),
        ],
        null,
      ),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!());
  const options = groupMemoriesQuery(client, "user-a", {
    groupId: GROUP,
    assignmentId: ASSIGNMENT,
  });
  const observer = harness.mount(options);
  await until(observer, idle);
  await observer.fetchNextPage();
  const changed = observer.getCurrentResult().data?.pages as MemoryPage[];
  expect(changed.map((item: r<MemoryPage>) => item.kind)).toEqual([
    "memories",
    "access_changed",
  ]);
  expect(memoryList(changed)).toEqual({ kind: "changed" });

  // What the browser does on `changed`: start the list again.
  const cache = harness.client() as unknown as {
    resetQueries(filters: r<{ queryKey: readonly unknown[] }>): Promise<void>;
  };
  await cache.resetQueries({ queryKey: options.queryKey });
  await until(
    observer,
    (result: r<Result>) => idle(result) && result.data?.pages.length === 1,
  );
  await observer.fetchNextPage();
  const list = memoryList(
    observer.getCurrentResult().data?.pages as MemoryPage[],
  );
  if (list.kind !== "ready")
    throw new Error(`Expected memories, got ${list.kind}`);
  expect(
    list.rows.map((row: r<MemoryRow>) => [
      row.id,
      row.status,
      row.replacements,
      row.reasons,
    ]),
  ).toEqual([
    ["m3", "active", [], []],
    ["m2", "superseded", [{ id: "m3", text: "Remembered m3" }], []],
    ["m1", "invalidated", [], ["source_deleted", "source_edited"]],
    // A replacement not read yet links without its text.
    ["m0", "superseded", [{ id: "m9", text: null }], []],
  ]);
  // The restart read the first page again without a cursor, then followed the new epoch's cursor.
  const cursors = sent.map((request) =>
    new URL(request.url).searchParams.get("cursor"),
  );
  expect(cursors).toEqual([null, cursor(7, "m4"), null, cursor(8, "m2")]);
  expect(new URL(sent[0]!.url).pathname).toBe(
    `/v2/groups/${GROUP}/assignments/${ASSIGNMENT}/memories`,
  );
});

test("pages of two epochs never mix, and a refused first page says why", () => {
  const items = [
    {
      id: "m1",
      text: "t",
      sourceStartAt: "",
      sourceEndAt: "",
      status: "active" as const,
      supersededBy: [],
      reasons: [],
      citations: [],
    },
  ];
  const at = (accessEpoch: number): MemoryPage => ({
    kind: "memories",
    accessEpoch,
    items,
    next: null,
  });
  expect(memoryList(undefined)).toEqual({ kind: "loading" });
  expect(memoryList([at(7), at(8)])).toEqual({ kind: "changed" });
  expect(memoryList([{ kind: "not_found" }])).toEqual({
    kind: "unavailable",
    text: "This chat is no longer shared with the group.",
  });
  expect(memoryList([{ kind: "not_authorized" }])).toMatchObject({
    kind: "unavailable",
  });
  expect(memoryList([at(7), { kind: "not_authorized" }])).toEqual({
    kind: "changed",
  });
  expect(memoryList([at(7)])).toMatchObject({ kind: "ready" });
  expect(
    assignmentList([
      { kind: "assignments", accessEpoch: 3, items: [], next: "x" },
      { kind: "access_changed" },
    ]),
  ).toEqual({ kind: "changed" });
});

test("owner memories, assignments and search are read with their declared fields, and a newer kind is unsupported", async () => {
  const owner = scriptedClient(() =>
    page(
      0,
      [
        memory("m1", 1, {
          speakerRef: "s",
          subjectRef: null,
          citations: [
            {
              sourceMessageId: "message-m1",
              revision: "original",
              sentAt: "2026-10-01T00:01:00.000Z",
            },
          ],
        }),
      ],
      null,
    ),
  );
  const own = await readOwnerMemories(owner.client, CHAT_KEY, null);
  expect(own).toMatchObject({
    kind: "memories",
    accessEpoch: null,
    next: null,
  });
  expect(own.kind === "memories" ? Object.keys(own.items[0]!) : []).toEqual([
    "id",
    "text",
    "sourceStartAt",
    "sourceEndAt",
    "status",
    "supersededBy",
    "reasons",
    "citations",
  ]);
  // A citation keeps its message id and time; the revision is not kept.
  expect(own.kind === "memories" ? own.items[0]?.citations : []).toEqual([
    { sourceMessageId: "message-m1", sentAt: "2026-10-01T00:01:00.000Z" },
  ]);
  expect(Object.fromEntries(new URL(owner.sent[0]!.url).searchParams)).toEqual({
    chatKey: CHAT_KEY,
    limit: "50",
  });
  const newer = scriptedClient(() =>
    Response.json({ kind: "archived" }, { status: 409 }),
  );
  expect(await readAssignments(newer.client, GROUP, null)).toEqual({
    kind: "unsupported",
  });
  const shared = scriptedClient(() =>
    Response.json({
      kind: "assignments",
      accessEpoch: 4,
      items: [
        {
          assignmentId: ASSIGNMENT,
          memberTenantId: "user-b",
          mode: "chat",
          assignedAt: 5,
        },
      ],
      next: null,
    }),
  );
  expect(await readAssignments(shared.client, GROUP, null)).toEqual({
    kind: "assignments",
    accessEpoch: 4,
    items: [
      {
        assignmentId: ASSIGNMENT,
        memberTenantId: "user-b",
        mode: "chat",
        assignedAt: 5,
      },
    ],
    next: null,
  });
  const found = scriptedClient(() =>
    Response.json({
      kind: "memories",
      items: [
        {
          id: "m1",
          text: "Dinner is at Restoran Melur",
          sourceStartAt: "2026-10-01T00:00:00.000Z",
          sourceEndAt: "2026-10-01T00:00:00.000Z",
          speakerRef: null,
          subjectRef: null,
          citations: [
            {
              sourceMessageId: "message-m1",
              revision: "original",
              sentAt: "2026-10-01T00:00:00.000Z",
            },
          ],
        },
      ],
    }),
  );
  expect(await searchMemories(found.client, CHAT_KEY, "melur")).toEqual([
    {
      id: "m1",
      text: "Dinner is at Restoran Melur",
      sourceStartAt: "2026-10-01T00:00:00.000Z",
      sourceEndAt: "2026-10-01T00:00:00.000Z",
      status: "active",
      supersededBy: [],
      reasons: [],
      citations: [
        { sourceMessageId: "message-m1", sentAt: "2026-10-01T00:00:00.000Z" },
      ],
    },
  ]);
  expect(new URL(found.sent[0]!.url).searchParams.get("q")).toBe("melur");
});

const rowFile = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/memories/components/MemoryRowView.tsx",
    import.meta.url,
  ),
);
await mock.module(
  realpathSync(Bun.resolveSync("react-native", rowFile)),
  () => ({
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  }),
);
const { MemoryRowView } = (await import(rowFile)) as {
  MemoryRowView: (props: r<Record<string, unknown>>) => unknown;
};

type Node = { type: unknown; props: Record<string, unknown> };
function walk(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(walk);
  if (typeof value !== "object" || value === null || !("props" in value))
    return [];
  const node = value as Node;
  return [node, ...walk(node.props.children)];
}
function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return walk(value)[0] === undefined
    ? ""
    : text((value as Node).props.children);
}

test("a superseded memory is struck through and links its replacement; an invalidated one says why", () => {
  const shown: string[] = [];
  const base = {
    id: "m2",
    text: "Dinner at 7",
    sourceStartAt: "2026-10-01T00:00:00.000Z",
    sourceEndAt: "2026-10-02T00:00:00.000Z",
    supersededBy: ["m3"],
    reasons: [],
  };
  const superseded = MemoryRowView({
    memory: {
      ...base,
      status: "superseded",
      replacements: [{ id: "m3", text: "Dinner at 8" }],
    },
    onShow: (id: string) => shown.push(id),
  });
  const nodes = walk(superseded);
  const struck = nodes.find((node: r<Node>) => text(node) === "Dinner at 7");
  expect(JSON.stringify(struck?.props.style)).toContain("line-through");
  const link = nodes.find(
    (node: r<Node>) => node.props.accessibilityRole === "link",
  );
  expect(text(link)).toBe("Replaced by: Dinner at 8");
  (link?.props.onPress as () => void)();
  expect(shown).toEqual(["m3"]);
  expect(text(superseded)).toContain("2026-10-01 to 2026-10-02");

  const invalidated = MemoryRowView({
    memory: {
      ...base,
      status: "invalidated",
      supersededBy: [],
      reasons: ["source_deleted"],
      replacements: [],
    },
    onShow: () => undefined,
  });
  expect(text(invalidated)).toContain(
    "No longer used: a message it cites was deleted.",
  );
  expect(JSON.stringify(walk(invalidated)[1]?.props.style)).not.toContain(
    "line-through",
  );
});
