import { Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { Button, Image, Menu } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import { MenuButtonView } from "../../../modules/material-expressive";
import { ICONS } from "../icons";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { ICON_SIZE } from "./Icon";
import { androidColor } from "./nativeModifiers";
import { NativeHost } from "./NativeHost";

/** One action in an overflow menu. */
type OverflowItem = { key: string; label: string };

export type OverflowMenuProps = {
  /** What a screen reader says for the button: "More actions". */
  label: string;
  /** The actions, in the menu's order; with none the button is left out. */
  items: readonly OverflowItem[];
  onSelect: (key: string) => void;
  /**
   * The menu sits in the native top app bar (`Stack.Toolbar`). On Android the
   * bar's items are drawn in a Compose host already, so the menu takes no
   * host of its own there.
   */
  inBar?: boolean;
};

/**
 * Android: the overflow icon button that drops M3 Expressive's menu (ui.md
 * 1.10, `26ce8142`): Compose's own `DropdownMenuPopup` anchored to the button
 * (from the app's Material module), which places the menu under the button,
 * grows it from there with the expressive motion and closes it on an outside
 * tap or Back, around one `DropdownMenuGroup` (the group shape, its level 2
 * shadow) whose items take their corners from their place in it, text in
 * bodyLarge. The button waits until its Material Symbol is drawn, as the
 * bar's other items do.
 */
function AndroidOverflowMenu(props: r<OverflowMenuProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const kebab = useNativeSymbol("kebab", BAR_SYMBOL_SIZE, "foreground");
  if (props.items.length === 0 || kebab.android === null) return null;
  const menu = (
    <MenuButtonView
      items={props.items}
      description={props.label}
      containerColor={tokens.popover}
      contentColor={tokens.foreground}
      onItemChosen={(event) => props.onSelect(event.nativeEvent.key)}
    >
      <ComposeIcon
        source={kebab.android}
        size={BAR_SYMBOL_SIZE}
        tint={androidColor(tokens.foreground)}
      />
    </MenuButtonView>
  );
  if (props.inBar === true) return menu;
  return (
    <NativeHost size={{ width: theme.size.hit, height: theme.size.hit }}>
      {menu}
    </NativeHost>
  );
}

/** iOS: the system menu on a glass button with the ellipsis, its actions as plain buttons. */
function IosOverflowMenu(props: r<OverflowMenuProps>) {
  const { tokens } = useTheme();
  if (props.items.length === 0) return null;
  return (
    <NativeHost matchContents>
      <Menu
        label={
          <Image
            systemName={ICONS.kebab.ios}
            modifiers={[
              font({ size: ICON_SIZE, weight: "semibold" }),
              foregroundStyle(tokens.foreground),
            ]}
          />
        }
        modifiers={[
          buttonStyle("glass"),
          buttonBorderShape("circle"),
          controlSize("regular"),
          accessibilityLabel(props.label),
        ]}
      >
        {props.items.map((item: r<OverflowItem>) => (
          <Button
            key={item.key}
            label={item.label}
            onPress={() => props.onSelect(item.key)}
          />
        ))}
      </Menu>
    </NativeHost>
  );
}

/**
 * The actions a bar or a screen has no room for, behind the overflow button:
 * M3 Expressive's menu on Android, the system menu on iOS. The platform places
 * the menu at the button.
 */
export function OverflowMenu(props: r<OverflowMenuProps>) {
  return useTheme().platform === "ios" ? (
    <IosOverflowMenu {...props} />
  ) : (
    <AndroidOverflowMenu {...props} />
  );
}
