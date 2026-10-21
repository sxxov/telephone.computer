import { Menu } from "../overlays/Menu";
import { AndroidMenu } from "../overlays/native/MenuAndroid";
import { menuSpec } from "../overlays/native/menuItems";
import { useLayout } from "../primitives/layout";
import { useTheme } from "../theme/useTheme";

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
 * The actions a bar or a screen has no room for, behind the overflow button:
 * a preset of the kit's `Menu` (UL-14), with the ellipsis as its trigger.
 *
 * @deprecated Use `Menu` with an icon trigger, or `useBarActions`' `menu` in
 * a bar; screen cards move their callers (UL-30 removes it).
 */
export function OverflowMenu(props: r<OverflowMenuProps>) {
  const theme = useTheme();
  const layout = useLayout(undefined);
  const menu = {
    trigger: {
      kind: "icon" as const,
      icon: "kebab" as const,
      accessibilityLabel: props.label,
    },
    items: props.items,
    onSelect: props.onSelect,
  };
  // In Android's top app bar, which hosts Compose already, the menu takes no host of its own.
  if (props.inBar === true && theme.platform === "android")
    return props.items.length === 0 ? null : (
      <AndroidMenu spec={menuSpec(menu)} layout={layout} hosted={false} />
    );
  return <Menu {...menu} />;
}
