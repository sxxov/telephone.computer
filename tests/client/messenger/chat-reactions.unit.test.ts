import { afterEach, expect, test } from "bun:test";
import {
  ownReaction,
  plainEmoji,
  reactionChoices,
  reactionRequest,
} from "../../../packages/client/messenger/src/features/conversation/reactions";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import { reactionsQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { withChatFeatures } from "./chat-features.support";
import { queryHarness } from "./query.support";
import { FakeDevice, chatKeyOf, connection } from "./read-model.support";
import {
  call,
  draw,
  glyphs,
  labelled,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";

// Reactions in the long-press menu (M14): which the chat offers, what a tap
// asks of the source, the reactions a message has, and the row that shows them.

const ReactionsRow = await loadSource(
  "features/conversation/components/ReactionsRow.tsx",
  "ReactionsRow",
);

const harness = queryHarness();
afterEach(() => harness.reset());

const labels = (choices: readonly { label: string }[]) =>
  choices.map((choice) => choice.label);

test("a chat that takes any emoji offers the six, one that takes none offers none, and an allowed list narrows them", () => {
  expect(labels(reactionChoices({ allowed: [] }))).toEqual([
    "Love",
    "Thumbs up",
    "Laugh",
    "Surprised",
    "Sad",
    "Emphasise",
  ]);
  expect(reactionChoices(null)).toEqual([]);
  // The selector does not matter: a source may list the heart with or without it.
  expect(labels(reactionChoices({ allowed: ["❤", "👍", "🔥"] }))).toEqual([
    "Love",
    "Thumbs up",
  ]);
  expect(reactionChoices({ allowed: ["🔥"] })).toEqual([]);
});

test("the account's own reaction is the one marked mine, and tapping it takes it back", () => {
  const counts = [
    { emoji: "👍", count: 2, mine: false },
    { emoji: "❤", count: 1, mine: true },
  ];
  expect(ownReaction(counts)).toBe("❤");
  expect(ownReaction([{ emoji: "👍", count: 1, mine: false }])).toBeNull();
  expect(ownReaction([])).toBeNull();
  expect(plainEmoji("❤️")).toBe("❤");
  // Sources keep the heart without its selector, the menu offers it with: one reaction.
  expect(reactionRequest("❤️", "❤")).toBeNull();
  expect(reactionRequest("👍", "❤")).toBe("👍");
  expect(reactionRequest("👍", null)).toBe("👍");
});

const whatsapp = connection("whatsapp");

test("a message's reactions are read under the open connection and again when a change names the chat", async () => {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  const reads = withChatFeatures(fake);
  const key = chatKeyOf(1);
  reads.reactions.set(`${key}:m1`, [{ emoji: "👍", count: 2, mine: true }]);
  const readModel = createReadModel(fake.native);
  const query = reactionsQuery(readModel, whatsapp, key, ["m1"]);
  const shown = harness.watch(query);
  expect(await harness.client().fetchQuery(query)).toEqual({
    messages: [
      { messageId: "m1", reactions: [{ emoji: "👍", count: 2, mine: true }] },
    ],
  });
  // A message with none is left out of the answer.
  const none = reactionsQuery(readModel, whatsapp, key, ["m2"]);
  expect(await harness.client().fetchQuery(none)).toEqual({ messages: [] });
  expect(fake.callsFor("readReactions")).toHaveLength(2);
  // Someone reacts: the change names the chat, and the shown message reads again.
  reads.reactions.set(`${key}:m1`, [
    { emoji: "👍", count: 2, mine: true },
    { emoji: "😂", count: 1, mine: false },
  ]);
  await applyChange(harness.client(), readModel, {
    ...whatsapp,
    chatKeys: [key],
    maxSequence: null,
  });
  expect(
    (shown.getCurrentResult().data as { messages: { reactions: unknown[] }[] })
      .messages[0]?.reactions,
  ).toHaveLength(2);
});

const choices = reactionChoices({ allowed: [] });

function row(extra: r<Record<string, unknown>> = {}) {
  const picked: string[] = [];
  const tree = draw(ReactionsRow, {
    choices,
    own: null,
    onReact: (emoji: string) => picked.push(emoji),
    ...extra,
  });
  return { picked, tree };
}

test("the row has one 44 pt button per reaction, each named, and a tap reacts with it", () => {
  useThemeKind("ios-glass");
  const { picked, tree } = row();
  const buttons = nodes(tree, "Pressable");
  expect(buttons).toHaveLength(6);
  expect(
    buttons.map((button: r<Node>) => button.props.accessibilityLabel),
  ).toEqual(choices.map((choice) => `React with ${choice.label}`));
  for (const button of buttons)
    expect(styleOf(button)).toMatchObject({ width: 44, height: 44 });
  call(labelled(tree, "React with Laugh")[0]!, "onPress");
  expect(picked).toEqual(["😂"]);
  expect(text(tree)).toContain("❤️");
});

test("the account's own reaction shows picked, and the row is absent when the chat takes none", () => {
  useThemeKind("ios-glass");
  const { tree } = row({ own: "❤" });
  const states = nodes(tree, "Pressable").map(
    (button: r<Node>) =>
      (button.props.accessibilityState as { selected: boolean }).selected,
  );
  expect(states).toEqual([true, false, false, false, false, false]);
  expect(
    text(
      draw(ReactionsRow, { choices: [], own: null, onReact: () => undefined }),
    ),
  ).toBe("");
  expect(glyphs(tree)).toEqual([]);
});
