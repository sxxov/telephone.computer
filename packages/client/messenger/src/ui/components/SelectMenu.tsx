import type { IconName } from "../icons";
import { Menu } from "../overlays/Menu";
import type { SegmentOption } from "./SegmentedControl";

export type SelectMenuProps = {
  /** The button's symbol, such as `sort`. */
  icon: IconName;
  /** What a screen reader says for the button; the chosen option is added to it. */
  label: string;
  options: readonly SegmentOption[];
  selected: string;
  onSelect: (key: string) => void;
  /** @deprecated Ignored: every button the app draws on iOS is glass, in content too (§0 R-3). */
  inContent?: boolean;
};

/**
 * An icon button that opens the platform's menu of options, one of them
 * chosen (a sort order, a filter): a preset of the kit's `Menu` (UL-14) with
 * `selection: "single"`. The system places the menu at the button, so it
 * follows the text size.
 *
 * @deprecated Use `Menu` with `selection: "single"`; screen cards move their
 * callers (UL-30 removes it).
 */
export function SelectMenu(props: r<SelectMenuProps>) {
  return (
    <Menu
      trigger={{
        kind: "icon",
        icon: props.icon,
        accessibilityLabel: props.label,
      }}
      selection="single"
      items={props.options.map((option: r<SegmentOption>) => ({
        key: option.key,
        label: option.label,
        selected: option.key === props.selected,
      }))}
      onSelect={props.onSelect}
    />
  );
}
