import { Stack } from "expo-router";
import { OverflowMenu } from "../../../ui/components/OverflowMenu";
import { Text } from "../../../ui/components/Text";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";
import {
  ACTION_ITEMS,
  selectionTitle,
  splitActions,
  type BarAction,
  type MenuAction,
} from "../message-menu";
import type { MessageMenu } from "../message-menu-actions";

/** What the memories button is called. */
const MEMORIES = "Memories";

// The bar's items are components of their own, each drawing its Material
// Symbol to an image (Android's bar takes an image, not a symbol name); until
// the image is drawn the bar has no button for it, and draws again with it.
// Android's toolbar renders its children as components, so these are found.

type ButtonProps = { action: BarAction; menu: MessageMenu };

/**
 * Copy, Forward or Remember this (its cloud, C137), with the kit's symbol,
 * which the app draws for the bar at start; left out until it is drawn.
 */
function ActionButton(props: r<ButtonProps>) {
  const { icon, label } = ACTION_ITEMS[props.action];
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

/** The message's memories: a bar button that opens them in their bottom sheet (C137). */
function MemoriesButton(props: r<{ menu: MessageMenu }>) {
  const symbol = useNativeSymbol("memory", BAR_SYMBOL_SIZE, "foreground");
  if (props.menu.memories === null || symbol.android === null) return null;
  return (
    <Stack.Toolbar.Button
      icon={symbol.android}
      accessibilityLabel={MEMORIES}
      onPress={props.menu.onShowMemories}
    />
  );
}

/**
 * The overflow menu: the actions the bar has no room for, as text items, in
 * the kit's M3 Expressive menu (DR-13) rather than the router's, which draws
 * Material's older square-cornered one. The bar already hosts Compose.
 */
function ActionsMenu(
  props: r<{ actions: readonly MenuAction[]; menu: MessageMenu }>,
) {
  return (
    <OverflowMenu
      inBar
      label="More actions"
      items={props.actions.map((action: MenuAction) => ({
        key: action,
        label: ACTION_ITEMS[action].label,
      }))}
      onSelect={(key: string) => {
        const action = props.actions.find((item: MenuAction) => item === key);
        if (action !== undefined) props.menu.onAction(action);
      }}
    />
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
 * Android's selection bar (C137): the top app bar shows how many messages are
 * selected (the number alone, on one line), Copy, Forward and Remember this
 * as actions, the message's memories as a button that opens their sheet, and
 * the rest in the overflow menu: Reply (a swipe on the message replies too),
 * Select text, Message info, Star. The close button ends the selection.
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
        <Text role="title" color="foreground" numberOfLines={1}>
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
        <MemoriesButton menu={menu} />
        <ActionsMenu actions={overflow} menu={menu} />
      </Stack.Toolbar>
    </>
  );
}
