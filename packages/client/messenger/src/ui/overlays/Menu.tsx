import type { IconName } from "../icons";
import { useLayout } from "../primitives/layout";
import type { Layout, MenuItem } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { AndroidMenu } from "./native/MenuAndroid";
import { IosMenu } from "./native/MenuIos";
import { menuSpec } from "./native/menuItems";

/** What opens the menu: a glyph button (named for a screen reader) or a button with words. */
type MenuTrigger =
  | { kind: "icon"; icon: IconName; accessibilityLabel: string }
  | {
      kind: "button";
      label: string;
      icon?: IconName;
      /** What a screen reader says when the words alone do not say what the menu holds. */
      accessibilityLabel?: string;
    };

export type MenuProps = {
  trigger: MenuTrigger;
  /** The items in order; neighbours with the same `group` are set apart from the rest. With none the menu is left out. */
  items: readonly MenuItem[];
  /** `single`: the items are choices and the picked one is marked (a sort order). */
  selection?: "none" | "single";
  onSelect: (key: string) => void;
  layout?: Layout;
};

/**
 * A menu in content, the one menu of the app (DC-11): the system menu on a
 * Liquid Glass trigger on iOS, M3 Expressive's menu from the Material module
 * on Android (§5.4). Items carry their glyph, the picked choice's check (the
 * system's on iOS, §0 R-5), the destructive tone and groups. The platform
 * places the menu at its trigger and draws its own surface; the app draws no
 * shadow (§0 R-9). `OverflowMenu`, `SelectMenu` and IconButton's `menu` are
 * presets of it; the bar's menu is `useBarActions`'s.
 */
export function Menu(props: r<MenuProps>) {
  const theme = useTheme();
  const layout = useLayout(props.layout);
  if (props.items.length === 0) return null;
  const spec = menuSpec(props);
  return theme.platform === "android" ? (
    <AndroidMenu spec={spec} layout={layout} hosted />
  ) : (
    <IosMenu spec={spec} layout={layout} />
  );
}
