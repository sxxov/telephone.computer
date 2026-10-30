import { expect, test } from "bun:test";
import { canonicalChatKey } from "@common/contracts/source";
import { parseStoredDraft } from "../../../packages/client/messenger/src/data/draft-persistence";
import { load } from "./ui.support";
import { DraftStore } from "../../../packages/client/messenger/src/data/drafts";

// A draft keeps the lines its text was read to be (C150: nothing jumps on entering a chat): a draft that opens after a cold start is as
// tall as it was left in its first frame, where it used to be one line until its text view measured, and dropped as the page landed.

const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};
const read = (text: string) => ({ text, width: 402, fontScale: 1, count: 2 });

test("the lines a draft's text was read to be are kept with the draft, for that text only", () => {
  const drafts = new DraftStore();
  drafts.setText("owner", chat, "one two three four five six seven eight");
  drafts.setLinesRead(
    "owner",
    chat,
    read("one two three four five six seven eight"),
  );
  expect(drafts.read("owner", chat).lines?.count).toBe(2);
  // A reading of words the draft no longer holds says nothing of it.
  drafts.setLinesRead("owner", chat, read("old words"));
  expect(drafts.read("owner", chat).lines?.text).toBe(
    "one two three four five six seven eight",
  );
  // New words are unread until the field reads them: the old count is not theirs.
  drafts.setText("owner", chat, "one two three four five six seven eight nine");
  expect(drafts.read("owner", chat).lines).toBeUndefined();
});

test("the kept lines are stored with the draft and read back with it after a restart", () => {
  const drafts = new DraftStore();
  drafts.setText("owner", chat, "words");
  drafts.setLinesRead("owner", chat, read("words"));
  const body = JSON.stringify(drafts.read("owner", chat));
  const key = JSON.stringify(["owner", canonicalChatKey(chat)]);
  expect(parseStoredDraft({ key, body })?.entry.draft.lines).toEqual(
    read("words"),
  );
});

test("a field opens at the lines its draft was read to be, from its first frame, after a restart", async () => {
  const firstFrameLines = (await load(
    "fields/messageLines.ts",
    "firstFrameLines",
  )) as (theme: unknown, window: unknown, text: string) => number;
  const seedLines = (await load("fields/messageLines.ts", "seedLines")) as (
    read: unknown,
  ) => void;
  const theme = {
    textStyle: { body: { rn: { fontSize: 17 } } },
    size: { hit: 44 },
    spacing: { 4: 16 },
    layout: { item: 8 },
  };
  const window = { width: 402, fontScale: 1 };
  const text =
    "a draft of two lines, said in a few more words than one line has";
  // Nothing read yet (a cold start): the count is a rough guess from the text's length.
  const guess = firstFrameLines(theme, window, text);
  seedLines({ text, width: 402, fontScale: 1, count: 9 });
  expect(firstFrameLines(theme, window, text)).toBe(9);
  // At another width or text size the kept count says nothing.
  expect(firstFrameLines(theme, { width: 320, fontScale: 1 }, text)).not.toBe(
    9,
  );
});

test("a draft with no count kept is guessed by wrapping its words, so two lines of words are two lines and not three (C150, N3)", async () => {
  const firstFrameLines = (await load(
    "fields/messageLines.ts",
    "firstFrameLines",
  )) as (theme: unknown, window: unknown, text: string) => number;
  const theme = {
    textStyle: { body: { rn: { fontSize: 17 } } },
    size: { hit: 44 },
    spacing: { 4: 16 },
    layout: { item: 8 },
  };
  const window = { width: 402, fontScale: 1 };
  // The AD's two-line draft (59 characters: its length over a line's width rounded up to three).
  expect(
    firstFrameLines(
      theme,
      window,
      "Yes: Who can send the lychee deck to the client before 3pm?",
    ),
  ).toBe(2);
  // The five-line text of round 9 (its words are long to break): five.
  expect(
    firstFrameLines(
      theme,
      window,
      "Yes: Who can send the lychee deck to the clientWe will bring the cake and the fruit for everyone on Sunday okay before 3pm?",
    ),
  ).toBe(5);
  // Nothing is no line; a break in the words is a line.
  expect(firstFrameLines(theme, window, "")).toBe(0);
  expect(firstFrameLines(theme, window, "one\ntwo\nthree")).toBe(3);
});
