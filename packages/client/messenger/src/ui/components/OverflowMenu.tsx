import {
  DropdownMenu,
  DropdownMenuItem,
  Icon as ComposeIcon,
  IconButton,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Button, Image, Menu } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import { ICONS } from "../icons";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import {
  EXPRESSIVE_MENU,
  ExpressiveMenuItems,
  expressiveItem,
} from "./ExpressiveMenu";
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
 * 1.10): the kit's container with the large corners and level 2 shadow, items
 * extra small with the first and last medium at the outside, text in
 * bodyLarge. The button waits until its Material Symbol is drawn, as the
 * bar's other items do.
 */
function AndroidOverflowMenu(props: r<OverflowMenuProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const [open, setOpen] = useState(false);
  const kebab = useNativeSymbol("kebab", BAR_SYMBOL_SIZE, "foreground");
  if (props.items.length === 0 || kebab.android === null) return null;
  const menu = (
    <DropdownMenu
      expanded={open}
      onDismissRequest={() => setOpen(false)}
      {...EXPRESSIVE_MENU}
    >
      <DropdownMenu.Trigger>
        <IconButton
          onClick={() => setOpen(true)}
          modifiers={[semantics({ contentDescription: props.label })]}
        >
          <ComposeIcon
            source={kebab.android}
            size={BAR_SYMBOL_SIZE}
            tint={androidColor(tokens.foreground)}
          />
        </IconButton>
      </DropdownMenu.Trigger>
      <ExpressiveMenuItems>
        {props.items.map((item: r<OverflowItem>, index: number) => (
          <DropdownMenuItem
            key={item.key}
            onClick={() => {
              setOpen(false);
              props.onSelect(item.key);
            }}
            modifiers={expressiveItem(
              theme,
              { index, count: props.items.length },
              false,
            )}
          >
            <DropdownMenuItem.Text>
              <ComposeText
                color={androidColor(tokens.foreground)}
                style={{ typography: "bodyLarge" }}
              >
                {item.label}
              </ComposeText>
            </DropdownMenuItem.Text>
          </DropdownMenuItem>
        ))}
      </ExpressiveMenuItems>
    </DropdownMenu>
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
