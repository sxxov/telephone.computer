import { Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import { MenuButtonView } from "../../../../modules/material-expressive";
import { androidColor } from "../../primitives/nativeModifiers";
import { ICONS } from "../../icons";
import {
  menuLeads,
  menuRuns,
  nativeMenuItem,
  type MenuRun,
} from "../../overlays/native/menuItems";
import type { MenuItem } from "../../primitives/vocabulary";
import { useTheme } from "../../theme/useTheme";
import { symbolFile } from "../look";
import type { BarSymbols } from "./barButtons";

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
 * item's check, red items, disabled items and groups. It waits for its glyph,
 * as the bar's other buttons do.
 */
export function AndroidBarMenu(
  props: r<{ menu: BarMenu; symbols: BarSymbols }>,
) {
  const { color } = useTheme();
  const { menu, symbols } = props;
  const more = symbols("more");
  if (menu.items.length === 0 || more === null) return null;
  const check = symbolFile(symbols("check"));
  const leads = menuLeads(menu.items, false);
  return (
    <MenuButtonView
      items={menu.items.map((item: r<MenuItem>) =>
        nativeMenuItem(item, symbols, false, leads),
      )}
      description={menu.accessibilityLabel}
      containerColor={color.surface.modal.base}
      contentColor={color.text.primary}
      destructiveColor={color.status.destructive}
      selectedContainerColor={color.state.selected}
      selectedContentColor={color.text.primary}
      // Always a string: the view's check is not nullable, and "" draws none.
      checkIcon={check}
      onItemChosen={(event) => menu.onSelect(event.nativeEvent.key)}
    >
      <ComposeIcon
        source={more}
        size={symbols.size}
        tint={androidColor(color.text.primary)}
      />
    </MenuButtonView>
  );
}
