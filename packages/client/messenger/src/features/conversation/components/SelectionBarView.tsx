import { Stack } from "expo-router";
import { Text } from "../../../ui/components/Text";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";
import { ownerChip, type MemoryEntry } from "../memory-marks";
import {
  ACTION_ITEMS,
  selectionTitle,
  splitActions,
  type BarAction,
  type MenuAction,
} from "../message-menu";
import type { MessageMenu } from "../message-menu-actions";

/** The words of the memories menu and of its last row. */
const MEMORIES = "Memories";
const VIEW_ALL = "View all message memories…";

// The bar's items are components of their own, each drawing its Material
// Symbol to an image (Android's bar takes an image, not a symbol name); until
// the image is drawn the bar has no button for it, and draws again with it.
// Android's toolbar renders its children as components, so these are found.

/** One of the actions the bar shows as a button: Reply, Copy, Forward. */
function ActionButton(props: r<{ action: BarAction; menu: MessageMenu }>) {
  const { label, icon } = ACTION_ITEMS[props.action];
  const symbol = useNativeSymbol(icon, BAR_SYMBOL_SIZE, "foreground");
  if (symbol.android === null) return null;
  return (
    <Stack.Toolbar.Button
      icon={symbol.android}
      accessibilityLabel={label}
      onPress={() => props.menu.onAction(props.action)}
    />
  );
}

/** The memories behind one bar button: a menu of each memory's words and owner, and the row that opens them all. */
function MemoriesMenu(props: r<{ menu: MessageMenu }>) {
  const symbol = useNativeSymbol("memory", BAR_SYMBOL_SIZE, "foreground");
  const { menu } = props;
  const { memories } = menu;
  if (memories === null || symbol.android === null) return null;
  return (
    <Stack.Toolbar.Menu
      icon={symbol.android}
      title={MEMORIES}
      accessibilityLabel={MEMORIES}
    >
      {memories.entries.map((entry: r<MemoryEntry>) => (
        <Stack.Toolbar.MenuAction
          key={entry.id}
          onPress={() => menu.onOpenMemory(entry.id)}
        >
          {`${entry.text} · ${ownerChip(entry).label}`}
        </Stack.Toolbar.MenuAction>
      ))}
      {memories.count > memories.entries.length && (
        <Stack.Toolbar.MenuAction onPress={menu.onViewAllMemories}>
          {VIEW_ALL}
        </Stack.Toolbar.MenuAction>
      )}
    </Stack.Toolbar.Menu>
  );
}

/** The overflow menu: the actions the bar has no room for, as text items. */
function OverflowMenu(
  props: r<{ actions: readonly MenuAction[]; menu: MessageMenu }>,
) {
  const symbol = useNativeSymbol("kebab", BAR_SYMBOL_SIZE, "foreground");
  if (props.actions.length === 0 || symbol.android === null) return null;
  return (
    <Stack.Toolbar.Menu icon={symbol.android} accessibilityLabel="More actions">
      {props.actions.map((action: MenuAction) => (
        <Stack.Toolbar.MenuAction
          key={action}
          onPress={() => props.menu.onAction(action)}
        >
          {ACTION_ITEMS[action].label}
        </Stack.Toolbar.MenuAction>
      ))}
    </Stack.Toolbar.Menu>
  );
}

/** The button that ends the selection, in the place of the back arrow. */
function CloseButton(props: r<{ end: () => void }>) {
  const symbol = useNativeSymbol("close", BAR_SYMBOL_SIZE, "foreground");
  if (symbol.android === null) return null;
  return (
    <Stack.Toolbar.Button
      icon={symbol.android}
      accessibilityLabel="Cancel selection"
      onPress={props.end}
    />
  );
}

/**
 * Android's selection bar (ui.md 3.3): the top app bar shows how many messages
 * are selected, Reply, Copy and Forward as actions, the message's memories as
 * a menu, and the rest in the overflow menu; the close button ends the selection.
 */
export function SelectionBarView(
  props: r<{ menu: MessageMenu; end: () => void }>,
) {
  const { tokens } = useTheme();
  const { menu } = props;
  const { bar, overflow } = splitActions(menu.actions);
  return (
    <>
      <Stack.Title asChild>
        <Text role="headline" color="foreground">
          {selectionTitle(1)}
        </Text>
      </Stack.Title>
      <Stack.Toolbar
        placement="left"
        backgroundColor={tokens.background}
        tintColor={tokens.foreground}
      >
        <CloseButton end={props.end} />
      </Stack.Toolbar>
      <Stack.Toolbar
        placement="right"
        backgroundColor={tokens.background}
        tintColor={tokens.foreground}
      >
        {bar.map((action: BarAction) => (
          <ActionButton key={action} action={action} menu={menu} />
        ))}
        <MemoriesMenu menu={menu} />
        <OverflowMenu actions={overflow} menu={menu} />
      </Stack.Toolbar>
    </>
  );
}
