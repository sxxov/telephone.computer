import { Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import type { ImageSourcePropType } from "react-native";
import {
  MenuButtonView,
  type NativeMenuItem,
} from "../../../../modules/material-expressive";
import { androidColor } from "../../components/nativeModifiers";
import { ICONS, type IconName } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";
import { BAR_SYMBOL_SIZE } from "../../symbols";
import { useTheme } from "../../theme/useTheme";
import { symbolFile } from "../look";

type BarMenu = {
  accessibilityLabel: string;
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
};

type Symbols = (name: IconName) => ImageSourcePropType | null;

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

/** A run of neighbouring items: one group's, or one item with no group. */
type Run = { group: string | undefined; items: r<MenuItem>[] };

/** Neighbouring items of one group, together; an item with no group stands alone. */
function runsOf(items: readonly r<MenuItem>[]): Run[] {
  const runs: Run[] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (
      last !== undefined &&
      item.group !== undefined &&
      last.group === item.group
    )
      last.items.push(item);
    else runs.push({ group: item.group, items: [item] });
  }
  return runs;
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
  return runsOf(items).flatMap((run: r<Run>) =>
    run.group === undefined
      ? run.items.map((item: r<MenuItem>) => iosAction(item, onSelect))
      : [
          <Router.Toolbar.Menu key={`group-${run.group}`} inline>
            {run.items.map((item: r<MenuItem>) => iosAction(item, onSelect))}
          </Router.Toolbar.Menu>,
        ],
  );
}

/** An item as the Material module's menu takes it. */
function nativeItem(item: r<MenuItem>, symbols: Symbols): NativeMenuItem {
  const icon = item.icon === undefined ? "" : symbolFile(symbols(item.icon));
  return {
    key: item.key,
    label: item.label,
    ...(icon === "" ? {} : { icon }),
    ...(item.selected === undefined ? {} : { checked: item.selected }),
    ...(item.tone === "destructive" ? { destructive: true } : {}),
    ...(item.group === undefined ? {} : { group: item.group }),
  };
}

/**
 * Android: the overflow button in the top app bar that drops M3 Expressive's
 * menu (the app's Material module), with each item's glyph, the picked
 * item's check, red items and groups. It waits for its glyph, as the bar's
 * other buttons do. The module has no disabled item, so a disabled item's
 * choice is ignored.
 */
export function AndroidBarMenu(props: r<{ menu: BarMenu; symbols: Symbols }>) {
  const { color, tokens } = useTheme();
  const { menu, symbols } = props;
  const kebab = symbols("kebab");
  if (menu.items.length === 0 || kebab === null) return null;
  const check = symbolFile(symbols("check"));
  const disabled = new Set(
    menu.items
      .filter((item: r<MenuItem>) => item.disabled === true)
      .map((item: r<MenuItem>) => item.key),
  );
  return (
    <MenuButtonView
      items={menu.items.map((item: r<MenuItem>) => nativeItem(item, symbols))}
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
