import {
  Button,
  ContextMenu,
  Group,
  Picker,
  RNHostView,
  Section,
  Text,
} from "@expo/ui/swift-ui";
import {
  contentShape,
  pickerStyle,
  shapes,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { useState, type ReactElement } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { ICONS } from "../../../ui/icons";
import { NativeHost } from "../../../ui/components/NativeHost";
import { useTheme } from "../../../ui/theme/useTheme";
import { ownerChip, type MemoryEntry } from "../memory-marks";
import {
  ACTION_ITEMS,
  type MenuAction,
  type MenuMemories,
  type ReactionPalette,
} from "../message-menu";
import type { MessageMenu } from "../message-menu-actions";
import type { ReactionChoice } from "../reactions";

export type MessageMenuViewProps = {
  menu: MessageMenu;
  /** The bubble, drawn in the timeline's row; a long press on it opens the menu. */
  children: ReactElement;
  /** The bubble as the menu shows it above the items. */
  preview: ReactElement;
};

/** The words of the item that takes the account's reaction back. */
const REMOVE_REACTION = "Remove Reaction";
/** The title of the section that lists the message's memories. */
const MEMORIES_TITLE = "Memories";
/** The row that opens every memory of the message. */
const VIEW_ALL = "View all message memories…";

/**
 * The reactions as the system's palette, one row at the top of the menu with
 * the account's own picked. The palette reports a change of choice, so
 * picking the one already picked is not a tap: "Remove Reaction" takes it back.
 */
function Reactions(
  props: r<{ palette: ReactionPalette; onReact: (emoji: string) => void }>,
) {
  const { palette } = props;
  return (
    <Picker
      label="Reactions"
      selection={palette.selected}
      onSelectionChange={(emoji: string | null) => {
        if (emoji !== null) props.onReact(emoji);
      }}
      modifiers={[pickerStyle("palette")]}
    >
      {palette.choices.map((choice: r<ReactionChoice>) => (
        <Text key={choice.emoji} modifiers={[tag(choice.emoji)]}>
          {choice.emoji}
        </Text>
      ))}
    </Picker>
  );
}

/** The message's memories in a titled section: one item each (its words, and whose it is), and the row that opens them all. */
function Memories(
  props: r<{
    memories: MenuMemories;
    onOpen: (id: string) => void;
    onViewAll: () => void;
  }>,
) {
  const { memories } = props;
  return (
    <Section title={MEMORIES_TITLE}>
      {memories.entries.map((entry: r<MemoryEntry>) => (
        <Button key={entry.id} onPress={() => props.onOpen(entry.id)}>
          <Text>{entry.text}</Text>
          <Text>{ownerChip(entry).label}</Text>
        </Button>
      ))}
      {memories.count > memories.entries.length && (
        <Button
          label={VIEW_ALL}
          systemImage={ICONS.forward.ios}
          onPress={props.onViewAll}
        />
      )}
    </Section>
  );
}

function Items(props: r<{ menu: MessageMenu }>) {
  const { menu } = props;
  return (
    <>
      {menu.palette !== null && (
        <Reactions palette={menu.palette} onReact={menu.onReact} />
      )}
      {menu.palette !== null && menu.palette.own !== null && (
        <Button
          label={REMOVE_REACTION}
          systemImage={ICONS.close.ios}
          onPress={menu.onRemoveReaction}
        />
      )}
      {menu.actions.map((action: MenuAction) => (
        <Button
          key={action}
          label={ACTION_ITEMS[action].label}
          systemImage={ICONS[ACTION_ITEMS[action].icon].ios}
          onPress={() => menu.onAction(action)}
        />
      ))}
      {menu.memories !== null && (
        <Memories
          memories={menu.memories}
          onOpen={menu.onOpenMemory}
          onViewAll={menu.onViewAllMemories}
        />
      )}
    </>
  );
}

/**
 * The iOS long-press menu (ui.md 3.3): the system's context menu on the
 * bubble. The system draws the lift, the blur, the dim and the haptic; the
 * bubble is its preview. The items are the reactions as a palette, then the
 * actions the chat allows, then a "Memories" section with the message's
 * memories. A message with nothing to offer is the bubble alone.
 *
 * The host takes its size from the bubble, but can keep a size the bubble has
 * outgrown (the bubble's words wrap again at a larger text size, or after the
 * row's first draw), and the next row then covered the bottom of the bubble
 * (DR-09). The bubble's own height, as React Native lays it out and draws it,
 * is the least room the row keeps for it.
 */
export function MessageMenuView(props: r<MessageMenuViewProps>) {
  const { menu } = props;
  const theme = useTheme();
  // The lifted preview keeps the bubble's own corners, and the system's shadow follows them (DR-15, `635d7d97`).
  const bubbleShape = contentShape(
    shapes.roundedRectangle({
      cornerRadius: theme.radius.bubble,
      roundedCornerStyle: "continuous",
    }),
    "contextMenuPreview",
  );
  const [drawn, setDrawn] = useState(0);
  const empty =
    menu.actions.length === 0 &&
    menu.palette === null &&
    menu.memories === null;
  if (empty) return props.children;
  return (
    <View style={{ minHeight: drawn }}>
      <NativeHost matchContents>
        <ContextMenu>
          <ContextMenu.Trigger>
            <Group modifiers={[bubbleShape]}>
              <RNHostView matchContents>
                <View
                  onLayout={(event: r<LayoutChangeEvent>) =>
                    setDrawn(event.nativeEvent.layout.height)
                  }
                >
                  {props.children}
                </View>
              </RNHostView>
            </Group>
          </ContextMenu.Trigger>
          <ContextMenu.Preview>
            <Group modifiers={[bubbleShape]}>
              <RNHostView matchContents>{props.preview}</RNHostView>
            </Group>
          </ContextMenu.Preview>
          <ContextMenu.Items>
            <Items menu={menu} />
          </ContextMenu.Items>
        </ContextMenu>
      </NativeHost>
    </View>
  );
}
