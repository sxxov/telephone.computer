import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { suggestionGroupOf } from "../../../packages/client/messenger/src/features/conversation/space";
import { chooseGroupView } from "../../../packages/client/messenger/src/features/groups/hooks/useGroupView";
import type { GroupItem } from "../../../packages/client/messenger/src/features/groups/requests";
import { SPACE_SELECTION_PAGES_MAX } from "../../../packages/client/messenger/src/limits";
import { spaceChatsQuery } from "../../../packages/client/messenger/src/features/memories/search-queries";
import { readSuggestion } from "../../../packages/client/messenger/src/features/suggestions/requests";
import { scriptedClient } from "./api.support";
import { queryHarness } from "./query.support";

// The Space a chat's suggestions come from is the chat's own (DR-23): the
// same chat shows the same suggestions opened from All or from any Space's tab.

const harness = queryHarness();
afterEach(() => {
  harness.reset();
  chooseGroupView({ kind: "all" });
});

const USER = "user-1";
const FALCON = "group-falcon";
const BOOK_CLUB = "group-book";
const chatKey = "c".repeat(64);
const otherChat = "d".repeat(64);
const target = {
  targetKey: "a".repeat(64),
  messageId: "message-7",
  sentAt: "2026-10-14T01:02:03.000Z",
  sequence: "42",
};

const space = (groupId: string, name: string) =>
  ({ groupId, name, status: "active" }) as GroupItem;
const spaces = [space(BOOK_CLUB, "Book club"), space(FALCON, "Falcon team")];

/** The server's selections: Falcon team shares the chat, Book club another chat. */
function server(url: URL): Response {
  const shared = url.pathname.includes(FALCON) ? chatKey : otherChat;
  return Response.json({
    kind: "selection",
    mode: "explicit",
    accessEpoch: 1,
    items: [{ chatKey: shared }],
    next: null,
  });
}

/** The tab a view names: null for All Chats. */
const tabOf = (view: r<{ kind: string; groupId?: string }>) =>
  view.kind === "paid" ? (view.groupId ?? null) : null;

/** What the open chat takes as its group, read the way the app reads the Spaces' selections. */
async function groupOfChat(
  client: Parameters<typeof spaceChatsQuery>[0],
  chat: string,
  tab: string | null = null,
  among: readonly GroupItem[] = spaces,
) {
  const selections = await Promise.all(
    among.map((group) =>
      harness.client().fetchQuery(spaceChatsQuery(client, USER, group.groupId)),
    ),
  );
  return suggestionGroupOf({
    chatKey: chat,
    spaces: among,
    reads: { selections: selections as never, pending: false },
    spacesPending: false,
    tab,
  });
}

test("a chat's suggestions are read from its own Space whether it is opened from All or from that Space's tab", async () => {
  const { client, sent } = scriptedClient(server);
  const opened: (string | null)[] = [];
  for (const tab of [
    { kind: "all" },
    { kind: "paid", groupId: FALCON },
    { kind: "paid", groupId: BOOK_CLUB },
  ] as const) {
    chooseGroupView(tab);
    opened.push(await groupOfChat(client, chatKey, tabOf(tab)));
  }
  expect(opened).toEqual([FALCON, FALCON, FALCON]);
  // The suggestion read goes to that group's route, with the tab out of it.
  const group = opened[0];
  if (group === null || group === undefined)
    throw new Error("No group for the chat");
  sent.length = 0;
  await readSuggestion(client, group, chatKey, target);
  expect(new URL(sent[0]!.url).pathname).toBe(
    `/v2/groups/${FALCON}/suggestions/${target.targetKey}`,
  );
});

const input = (selections: readonly unknown[], pending = false) => ({
  chatKey,
  spaces,
  reads: { selections: selections as never, pending },
  spacesPending: false,
  tab: null,
});

test("a chat in no Space, or whose Spaces are not yet read, has no group; a chat in several takes the first holding it", async () => {
  const { client } = scriptedClient(server);
  expect(await groupOfChat(client, "e".repeat(64))).toBeNull();
  // Even from a Space's own tab, a chat that Space fully read does not hold is in none.
  expect(await groupOfChat(client, "e".repeat(64), FALCON)).toBeNull();
  expect(suggestionGroupOf(input([], true))).toBeNull();
  expect(suggestionGroupOf(input([null, null]))).toBeNull();
  const everything = {
    mode: "all",
    accessEpoch: 1,
    keys: new Set<string>(),
    complete: true,
  } as const;
  expect(suggestionGroupOf(input([everything, everything]))).toBe(BOOK_CLUB);
});

const BIG = "group-big";
const big = [space(BIG, "Big club")];

/** The server's Big club: a list of chats longer than the lookup reads, none of them this chat. */
function bigServer(url: URL): Response {
  const page = Number(url.searchParams.get("after")?.slice(-8) ?? "0") + 1;
  const key = String(page).padStart(64, "0");
  return Response.json({
    kind: "selection",
    mode: "explicit",
    accessEpoch: 1,
    items: [{ chatKey: key }],
    next: key,
  });
}

test("a Space whose chat list is longer than the lookup reads gives its chat to its own tab, and to no other", async () => {
  const { client, sent } = scriptedClient((url: URL) =>
    url.pathname.includes(BIG) ? bigServer(url) : server(url),
  );
  // The lookup stops at its page limit, keeping what it reached as unfinished.
  expect(await groupOfChat(client, chatKey, null, big)).toBeNull();
  expect(sent).toHaveLength(SPACE_SELECTION_PAGES_MAX);
  // Opened from that Space's tab, the chat it did not reach is taken to be in it.
  expect(await groupOfChat(client, chatKey, BIG, big)).toBe(BIG);
  // From All, from another Space's tab, or while the Spaces load, there is nothing to go on.
  expect(await groupOfChat(client, chatKey, null, big)).toBeNull();
  const both = [...spaces, ...big];
  expect(await groupOfChat(client, chatKey, BOOK_CLUB, [...both])).toBe(FALCON);
  expect(await groupOfChat(client, "e".repeat(64), BOOK_CLUB, both)).toBeNull();
  expect(await groupOfChat(client, "e".repeat(64), BIG, both)).toBe(BIG);
  const unfinished = { ...input([null]), spaces: big, tab: BIG };
  expect(suggestionGroupOf({ ...unfinished, spacesPending: true })).toBeNull();
  // A chat the lookup did reach is in the Space whatever the tab.
  const reached = scriptedClient(() =>
    Response.json({
      kind: "selection",
      mode: "explicit",
      accessEpoch: 1,
      items: [{ chatKey }],
      next: "f".repeat(64),
    }),
  );
  expect(
    await groupOfChat(reached.client, chatKey, null, [
      space("group-reached", "Reached"),
    ]),
  ).toBe("group-reached");
});

test("the conversation screen takes its group from the chat, not from the Chats tab", () => {
  const source = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/src/features/conversation/screens/ConversationScreen.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  expect(source).toContain("useChatGroupId(");
  expect(source).not.toContain("useGroupView");
});
