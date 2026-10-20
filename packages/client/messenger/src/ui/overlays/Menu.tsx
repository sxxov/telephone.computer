import { OverflowMenu } from "../components/OverflowMenu";
import type { IconName } from "../icons";
import type { MenuItem } from "../primitives/vocabulary";

/** What opens the menu: a glyph button (named for a screen reader) or a button with words. */
type MenuTrigger =
  | { kind: "icon"; icon: IconName; accessibilityLabel: string }
  | { kind: "button"; label: string; icon?: IconName };

export type MenuProps = {
  trigger: MenuTrigger;
  items: readonly MenuItem[];
  /** `single`: the items are choices and the picked one is marked (a sort order). */
  selection?: "none" | "single";
  onSelect: (key: string) => void;
};

/**
 * A menu in content: the system menu on iOS, the M3 Expressive menu on
 * Android. Stub: today's overflow menu behind its own button; UL-14 draws
 * the trigger, icons, groups, picked and destructive items.
 */
export function Menu(props: r<MenuProps>) {
  const { trigger } = props;
  return (
    <OverflowMenu
      label={
        trigger.kind === "icon" ? trigger.accessibilityLabel : trigger.label
      }
      items={props.items}
      onSelect={props.onSelect}
    />
  );
}
