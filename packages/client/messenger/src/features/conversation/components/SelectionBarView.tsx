import { Stack } from "expo-router";
import { Text } from "../../../ui/components/Text";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";
import { useGlyphImage } from "../glyph-image";
import {
  ACTION_ITEMS,
  actionGlyph,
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

/** Copy or Forward, with the kit's symbol, which the app draws for the bar at start; left out until it is drawn. */
function KitButton(props: r<ButtonProps>) {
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

/** Remember this, with its cloud (C137), drawn the first time the bar shows it; left out until then. */
function RememberButton(props: r<ButtonProps>) {
  const image = useGlyphImage(
    actionGlyph(props.action),
    BAR_SYMBOL_SIZE,
    "foreground",
  );
  if (image === null) return null;
  return (
    <Stack.Toolbar.Button
      icon={image}
      accessibilityLabel={ACTION_ITEMS[props.action].label}
      onPress={() => props.menu.onAction(props.action)}
    />
  );
}

/** One of the actions the bar shows as a button: Copy, Forward, Remember this. */
function ActionButton(props: r<ButtonProps>) {
  return props.action === "remember" ? (
    <RememberButton {...props} />
  ) : (
    <KitButton {...props} />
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
        <Text role="headline" color="foreground" numberOfLines={1}>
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
        <OverflowMenu actions={overflow} menu={menu} />
      </Stack.Toolbar>
    </>
  );
}
