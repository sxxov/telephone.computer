import { afterEach, expect, test } from "bun:test";
import {
  ownReaction,
  plainEmoji,
  reactionChoices,
  reactionRequest,
} from "../../../packages/client/messenger/src/features/conversation/reactions";
import { env } from "./conversation.support";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import { reactionsQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { withChatFeatures } from "./chat-features.support";
import { queryHarness } from "./query.support";
import { FakeDevice, chatKeyOf, connection } from "./read-model.support";
import {
  call,
  draw,
  loadSource,
  nodes,
  text,
  useThemeKind,
} from "./conversation.support";
import { onAndroid, onIos } from "./message-menu.support";
import { modifierOf, pressable } from "./ui.support";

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
    "Thumbs up",
    "Love",
    "Laugh",
    "Surprised",
    "Sad",
    "Folded hands",
  ]);
  expect(reactionChoices(null)).toEqual([]);
  // The selector does not matter: a source may list the heart with or without it.
  expect(labels(reactionChoices({ allowed: ["❤", "👍", "🔥"] }))).toEqual([
    "Thumbs up",
    "Love",
  ]);
  expect(reactionChoices({ allowed: ["🔥"] })).toEqual([]);
});

test("the reactions are WhatsApp's six emoji in WhatsApp's order, with the folded hands in place of the old double exclamation mark (C135)", () => {
  const emoji = (choices: readonly { emoji: string }[]) =>
    choices.map((choice) => choice.emoji);
  expect(emoji(reactionChoices({ allowed: [] }))).toEqual([
    "👍",
    "❤️",
    "😂",
    "😮",
    "😢",
    "🙏",
  ]);
  // A chat on any network that takes any emoji is offered the same six; the set holds no symbol.
  for (const choice of reactionChoices({ allowed: [] })) {
    expect(/\p{Extended_Pictographic}/u.test(choice.emoji)).toBe(true);
    expect(choice.emoji).not.toBe("‼️");
  }
  // A source that lists the folded hands keeps it; one that does not offers the rest.
  expect(emoji(reactionChoices({ allowed: ["🙏"] }))).toEqual(["🙏"]);
  expect(emoji(reactionChoices({ allowed: ["👍", "❤", "😂"] }))).toEqual([
    "👍",
    "❤️",
    "😂",
  ]);
  // A reaction someone sends is the emoji they used, even one outside the six.
  expect(
    ownReaction([
      { emoji: "🔥", count: 1, mine: true },
      { emoji: "🙏", count: 3, mine: false },
    ]),
  ).toBe("🔥");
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
  useThemeKind("android");
  onAndroid();
  const tree = draw(ReactionsRow, {
    choices,
    own: null,
    onReact: (emoji: string) => picked.push(emoji),
    ...extra,
  });
  return { picked, tree };
}

test("on Android the row is a Material surface with one button per reaction, each named, and a tap reacts with it", () => {
  const { picked, tree } = row();
  const [surface] = nodes(tree, "Surface");
  expect(surface?.props.shape).toEqual({ shape: "pill" });
  expect(surface?.props.color).toBe(env.theme.tokens.popover);
  const buttons = nodes(tree, "Pressable");
  expect(buttons).toHaveLength(6);
  expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual(
    choices.map((choice) => `React with ${choice.label}`),
  );
  call(pressable(tree, "React with Laugh"), "onPress");
  expect(picked).toEqual(["😂"]);
  expect(text(tree)).toContain("❤️");
  // Material's own buttons grow their touch target to 48 dp; none is drawn smaller.
  expect(nodes(tree, "TextButton")).toHaveLength(6);
  onIos();
});

test("the account's own reaction is a tonal button that takes it back, and the row is absent when the chat takes none", () => {
  const { tree, picked } = row({ own: "❤" });
  expect(nodes(tree, "FilledTonalButton")).toHaveLength(1);
  expect(nodes(tree, "TextButton")).toHaveLength(5);
  const own = pressable(tree, "Remove Love reaction");
  expect(
    modifierOf(own.props.native as never, "semantics").contentDescription,
  ).toBe("Remove Love reaction");
  call(own, "onPress");
  // The row only reports the tap; the menu turns the account's own into taking it back.
  expect(picked).toEqual(["❤️"]);
  expect(
    text(
      draw(ReactionsRow, { choices: [], own: null, onReact: () => undefined }),
    ),
  ).toBe("");
  onIos();
});
