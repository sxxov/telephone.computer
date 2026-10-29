import type {
  ContextReactions,
  ContextSection,
  ReactionOption,
} from "../../ui/overlays/native/contextMenuTypes";
import type { SelectionAction } from "../../ui/screens/selectionTypes";
import type { MenuItem } from "../../ui/primitives/vocabulary";
import { ownerChip, type MemoryEntry } from "./memory-marks";
import {
  ACTION_ITEMS,
  splitActions,
  type BarAction,
  type MenuAction,
  type MessageMenu,
  type ReactionPalette,
} from "./message-menu";
import type { ReactionChoice } from "./reactions";

// What one message's menu (`MessageMenu`, the logic) says to the kit's
// components: the iOS context menu's items, palette and memories, and the
// Android selection bar's actions and overflow. The words are the feature's.

/** The words of the item that takes the account's reaction back. */
const REMOVE_REACTION = "Remove reaction";
/** What a screen reader calls the palette. */
const REACTIONS = "Reactions";
/** What a screen reader calls the palette's "+". */
const MORE_REACTIONS = "More reactions";
/** The title of the section that lists the message's memories. */
const MEMORIES_TITLE = "Memories";
/** The row that opens every memory of the message. */
const VIEW_ALL = "View all message memories…";
/** What the memories button of the selection bar is called. */
const MEMORIES = "Memories";

/** Keys of the context menu's section items, apart from the actions' (a `MenuAction`'s own words). */
const MEMORY = "memory:";
const ALL_MEMORIES = "memories:all";

type Item = MenuItem;

/** An action as a menu item: its words and glyph. */
function itemOf(action: MenuAction): Item {
  const { label, icon } = ACTION_ITEMS[action];
  return { key: action, label, icon };
}

/** The actions the chat allows, as the context menu's items. */
export function contextItems(menu: r<MessageMenu>): readonly Item[] {
  return menu.actions.map((action: MenuAction) => itemOf(action));
}

/** The palette's choices as the kit takes them: the account's own picked, each with what a screen reader says. */
export function reactionOptions(
  palette: r<ReactionPalette>,
): readonly ReactionOption[] {
  return palette.choices.map((choice: r<ReactionChoice>) => {
    const picked = palette.selected === choice.emoji;
    return {
      emoji: choice.emoji,
      label: choice.label,
      accessibilityLabel: picked
        ? `Remove ${choice.label} reaction`
        : `React with ${choice.label}`,
      picked,
    };
  });
}

/** The palette's "+", which opens the picker of every emoji; undefined where the chat's source takes only the six. */
export function moreReactions(
  menu: r<MessageMenu>,
): ContextReactions["more"] | undefined {
  return menu.palette?.more === true
    ? { label: MORE_REACTIONS, onPress: menu.onMoreReactions }
    : undefined;
}

/** The reaction palette with the account's own picked, and Remove reaction when it has one; undefined where the chat's source takes none. */
export function contextReactions(
  menu: r<MessageMenu>,
): ContextReactions | undefined {
  const { palette } = menu;
  if (palette === null) return undefined;
  const more = moreReactions(menu);
  return {
    label: REACTIONS,
    options: reactionOptions(palette),
    onReact: menu.onReact,
    ...(more === undefined ? {} : { more }),
    ...(palette.own === null
      ? {}
      : {
          remove: { label: REMOVE_REACTION, onPress: menu.onRemoveReaction },
        }),
  };
}

/** The message's memories as a titled section: one item each (its words, and whose it is), and the row that opens them all. */
export function contextSections(
  menu: r<MessageMenu>,
): readonly ContextSection[] {
  const { memories } = menu;
  if (memories === null) return [];
  return [
    {
      key: "memories",
      title: MEMORIES_TITLE,
      items: [
        ...memories.entries.map((entry: r<MemoryEntry>) => ({
          key: `${MEMORY}${entry.id}`,
          label: entry.text,
          detail: ownerChip(entry).label,
        })),
        ...(memories.count > memories.entries.length
          ? [{ key: ALL_MEMORIES, label: VIEW_ALL, icon: "forward" as const }]
          : []),
      ],
    },
  ];
}

/** Runs the action a key names (an item's key is its `MenuAction`); a key of no action does nothing. */
function selectAction(menu: r<MessageMenu>, key: string): void {
  const action = menu.actions.find(
    (candidate: MenuAction) => candidate === key,
  );
  if (action !== undefined) menu.onAction(action);
}

/** What choosing a context menu item does: an action, a memory, or all the memories. */
export function selectContext(menu: r<MessageMenu>, key: string): void {
  if (key === ALL_MEMORIES) menu.onViewAllMemories();
  else if (key.startsWith(MEMORY)) menu.onOpenMemory(key.slice(MEMORY.length));
  else selectAction(menu, key);
}

type BarItem = SelectionAction;

/** Copy, Forward and Remember this on the bar, then the message's memories when it has any (C137). */
export function barActions(menu: r<MessageMenu>): readonly BarItem[] {
  const { bar } = splitActions(menu.actions);
  return [
    ...bar.map((action: BarAction): BarItem => {
      const { label, icon } = ACTION_ITEMS[action];
      return { key: action, label, icon, onPress: () => menu.onAction(action) };
    }),
    ...(menu.memories === null
      ? []
      : [
          {
            key: "memories",
            label: MEMORIES,
            icon: "memories" as const,
            onPress: menu.onShowMemories,
          },
        ]),
  ];
}

/** The rest of the actions, in the menu's own order, behind the overflow: Reply first. */
export function overflowItems(menu: r<MessageMenu>): readonly Item[] {
  return splitActions(menu.actions).overflow.map((action: MenuAction) =>
    itemOf(action),
  );
}

/** What choosing an overflow item does. */
export function selectOverflow(menu: r<MessageMenu>, key: string): void {
  selectAction(menu, key);
}
