import { expect, test } from "bun:test";
import { contextReactions } from "../../../packages/client/messenger/src/features/conversation/context-items";
import {
  reactionPalette,
  type MessageMenu,
} from "../../../packages/client/messenger/src/features/conversation/message-menu";
import { EMOJI_SECTIONS } from "../../../packages/client/messenger/src/ui/domain/conversation/emojiSet";
import {
  emojiLines,
  pastedEmoji,
} from "../../../packages/client/messenger/src/ui/domain/conversation/emojiText";
import {
  chooseAction,
  previewActions,
} from "../../../packages/client/messenger/src/ui/overlays/native/contextMenuSpec";
import type { ContextOffer } from "../../../packages/client/messenger/src/ui/overlays/native/contextMenuTypes";

// "No option to select own emoji in reaction" (C150): the palette ends with a "+" that opens every emoji.

const features = (allowed: readonly string[]) =>
  ({ reactions: { allowed } }) as never;

test("the palette ends with a plus where the chat takes any emoji, and has none where it takes only some", () => {
  expect(reactionPalette(features([]), [], false)?.more).toBe(true);
  // A chat that lists the emoji it takes cannot take another, so there is no picker.
  expect(reactionPalette(features(["👍", "❤️"]), [], false)?.more).toBe(false);
});

function menuWith(more: boolean, log: (line: string) => void): r<MessageMenu> {
  const palette = reactionPalette(features(more ? [] : ["👍"]), [], false);
  return {
    actions: [],
    palette,
    memories: null,
    onAction: () => undefined,
    onReact: (emoji: string) => log(`react ${emoji}`),
    onRemoveReaction: () => undefined,
    onMoreReactions: () => log("more"),
    onOpenMemory: () => undefined,
    onViewAllMemories: () => undefined,
    onShowMemories: () => undefined,
  };
}

test("the plus is the capsule's last button and opens the picker, while a tap on an emoji reacts", () => {
  const calls: string[] = [];
  const reactions = contextReactions(
    menuWith(true, (line: string) => calls.push(line)),
  );
  expect(reactions?.more?.label).toBe("More reactions");
  const offer: ContextOffer = {
    items: [],
    reactions,
    onSelect: () => undefined,
  };
  const actions = previewActions(offer).filter(
    (action) => action.emoji !== undefined,
  );
  // Six emoji, then the plus: one capsule.
  expect(actions).toHaveLength(7);
  expect(actions.at(-1)?.key).toBe("react:more");
  chooseAction(offer, "react:more");
  chooseAction(offer, "react:👍");
  expect(calls).toEqual(["more", "react 👍"]);
});

test("a chat that takes only some emoji draws the six alone, without a plus", () => {
  const reactions = contextReactions(menuWith(false, () => undefined));
  expect(reactions?.more).toBeUndefined();
  const actions = previewActions({
    items: [],
    reactions,
    onSelect: () => undefined,
  }).filter((action) => action.emoji !== undefined);
  expect(actions.map((action) => action.key)).not.toContain("react:more");
});

test("any emoji can be typed or pasted: one emoji or a sequence of them, never words, digits or nothing", () => {
  for (const emoji of ["😎", "🔥", "👍🏽", "🇲🇾", "👨‍👩‍👧", "❤️", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "© "])
    expect(pastedEmoji(emoji), emoji).toBe(emoji.trim());
  for (const text of ["", "  ", "a", "ok 😎", "12", "好", "😎".repeat(40)])
    expect(pastedEmoji(text), text).toBeNull();
});

test("the picker lists the emoji in sections of equal lines, each section under its title, with every emoji once", () => {
  const lines = emojiLines(EMOJI_SECTIONS, 7);
  const titles = lines.flatMap((line) =>
    line.kind === "title" ? [line.text] : [],
  );
  expect(titles).toEqual(EMOJI_SECTIONS.map((section) => section.title));
  const rows = lines.flatMap((line) =>
    line.kind === "row" ? [line.emoji] : [],
  );
  expect(rows.every((row) => row.length <= 7 && row.length > 0)).toBe(true);
  const emoji = rows.flat();
  expect(emoji.length).toBeGreaterThan(1_000);
  expect(new Set(emoji).size).toBe(emoji.length);
  // The six of the palette are in it.
  for (const six of ["👍", "😂", "😮", "😢", "🙏"])
    expect(emoji).toContain(six);
  expect(new Set(lines.map((line) => line.key)).size).toBe(lines.length);
});
