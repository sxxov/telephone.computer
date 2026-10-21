import { Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import { MenuButtonView } from "../../../../modules/material-expressive";
import { androidColor } from "../../components/nativeModifiers";
import { ICONS } from "../../icons";
import {
  disabledKeys,
  menuRuns,
  nativeMenuItem,
  type MenuRun,
  type MenuSymbols,
} from "../../overlays/native/menuItems";
import type { MenuItem } from "../../primitives/vocabulary";
import { BAR_SYMBOL_SIZE } from "../../symbols";
import { useTheme } from "../../theme/useTheme";
import { symbolFile } from "../look";

type BarMenu = {
  accessibilityLabel: string;
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
};

/** One item as the system menu's action: its glyph, its check when picked, red when it loses something. */
function iosAction(
  item: r<MenuItem>,
  onSelect: (key: string) => void,
): ReactElement {
  return (
    <Router.Toolbar.MenuAction
      key={item.key}
      {...(item.icon === undefined ? {} : { icon: ICONS[item.icon].ios })}
      {...(item.selected === undefined ? {} : { isOn: item.selected })}
      destructive={item.tone === "destructive"}
      disabled={item.disabled === true}
      onPress={() => onSelect(item.key)}
    >
      {item.label}
    </Router.Toolbar.MenuAction>
  );
}

/**
 * iOS: the system menu's children, each a direct child as the toolbar reads
 * them: an action per item, and each group of items an inline section, so
 * the system sets it apart with a divider.
 */
export function iosMenuChildren(
  items: readonly r<MenuItem>[],
  onSelect: (key: string) => void,
): ReactElement[] {
  return menuRuns(items).flatMap((run: r<MenuRun>) =>
    run.group === undefined
      ? run.items.map((item: r<MenuItem>) => iosAction(item, onSelect))
      : [
          <Router.Toolbar.Menu key={`group-${run.group}`} inline>
            {run.items.map((item: r<MenuItem>) => iosAction(item, onSelect))}
          </Router.Toolbar.Menu>,
        ],
  );
}

/**
 * Android: the overflow button in the top app bar that drops M3 Expressive's
 * menu (the app's Material module), with each item's glyph, the picked
 * item's check, red items and groups. It waits for its glyph, as the bar's
 * other buttons do. The module has no disabled item, so a disabled item's
 * choice is ignored.
 */
export function AndroidBarMenu(
  props: r<{ menu: BarMenu; symbols: MenuSymbols }>,
) {
  const { color, tokens } = useTheme();
  const { menu, symbols } = props;
  const kebab = symbols("kebab");
  if (menu.items.length === 0 || kebab === null) return null;
  const check = symbolFile(symbols("check"));
  const disabled = disabledKeys(menu.items);
  return (
    <MenuButtonView
      items={menu.items.map((item: r<MenuItem>) =>
        nativeMenuItem(item, symbols, false),
      )}
      description={menu.accessibilityLabel}
      containerColor={color.surface.modal.base}
      contentColor={color.text.primary}
      destructiveColor={color.status.destructive}
      selectedContainerColor={color.state.selected}
      selectedContentColor={color.text.primary}
      // Always a string: the view's check is not nullable, and "" draws none.
      checkIcon={check}
      onItemChosen={(event) => {
        const { key } = event.nativeEvent;
        if (!disabled.has(key)) menu.onSelect(key);
      }}
    >
      <ComposeIcon
        source={kebab}
        size={BAR_SYMBOL_SIZE}
        tint={androidColor(tokens.foreground)}
      />
    </MenuButtonView>
  );
}
