import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chatSpaceOf } from "../../../packages/client/messenger/src/features/chat-settings/space";
import { suggestionGroupOf } from "../../../packages/client/messenger/src/features/conversation/space";
import { chooseGroupView } from "../../../packages/client/messenger/src/features/groups/hooks/useGroupView";
import type { GroupItem } from "../../../packages/client/messenger/src/features/groups/requests";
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

/** What the open chat takes as its group, read the way the app reads the Spaces' selections. */
async function groupOfChat(
  client: Parameters<typeof spaceChatsQuery>[0],
  chat: string,
) {
  const selections = await Promise.all(
    spaces.map((group) =>
      harness.client().fetchQuery(spaceChatsQuery(client, USER, group.groupId)),
    ),
  );
  const reads = { selections: selections as never, pending: false };
  return suggestionGroupOf(chatSpaceOf(chat, spaces, reads, false));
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
    opened.push(await groupOfChat(client, chatKey));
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

test("a chat in no Space, or whose Spaces are not yet read, has no group; a chat in several takes the first holding it", async () => {
  const { client } = scriptedClient(server);
  chooseGroupView({ kind: "paid", groupId: FALCON });
  expect(await groupOfChat(client, "e".repeat(64))).toBeNull();
  expect(
    suggestionGroupOf(
      chatSpaceOf(chatKey, spaces, { selections: [], pending: true }, false),
    ),
  ).toBeNull();
  const both = { selections: [null, null], pending: false };
  expect(
    suggestionGroupOf(chatSpaceOf(chatKey, spaces, both, false)),
  ).toBeNull();
  const everything = {
    mode: "all",
    accessEpoch: 1,
    keys: new Set<string>(),
    complete: true,
  } as const;
  expect(
    suggestionGroupOf(
      chatSpaceOf(
        chatKey,
        spaces,
        { selections: [everything, everything], pending: false },
        false,
      ),
    ),
  ).toBe(BOOK_CLUB);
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
