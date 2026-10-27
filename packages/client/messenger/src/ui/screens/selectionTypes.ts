import type { IconName } from "../icons";
import type { ActionTone, MenuItem } from "../primitives/vocabulary";

// The selection bar's props, in a module of plain types so a feature's logic
// can describe its actions without importing a component.

/** An action on what is selected; its glyph is drawn, its label is what a screen reader says. */
export type SelectionAction = {
  key: string;
  label: string;
  icon: IconName;
  /**
   * `destructive` loses something (Delete): iOS's toolbar draws its glyph in
   * the destructive colour; M3's contextual bar draws every action in its
   * icon colour, as Google's apps do, and the confirmation says the rest.
   */
  tone?: ActionTone;
  onPress: () => void;
  disabled?: boolean;
};

/** The actions behind an overflow button, for what does not fit beside the others (Reply, Star). */
export type SelectionMenu = {
  /** What a screen reader says for the button: "More actions". */
  accessibilityLabel: string;
  /** The items in order; neighbours with the same `group` are set apart. */
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
};

export type SelectionBarProps = {
  /** What is selected: "3 selected". */
  title: string;
  actions: readonly SelectionAction[];
  /** Further actions behind an overflow button after `actions`: Android's last bar button, iOS's last toolbar item. */
  menu?: SelectionMenu;
  /** Leaves selection mode. */
  onClose: () => void;
  /**
   * iOS: the bar is over a list that scrolls under its capsule (a list screen's selection mode), so the list fades
   * into the page's tone under the capsule and ends above it, as it does under a bottom action (AD5-6). A bar over a
   * page that draws its own floor leaves it off.
   */
  floor?: boolean;
  /**
   * Android: content scrolls under the bar (the screen reads it from its list), so the bar steps to its scrolled
   * container tone while it does and rests on the page's tone otherwise, as every bar over scrolling content does
   * (AD5-4); without it the bar keeps the colour the screen gave it. iOS's bar is the system's.
   */
  under?: boolean;
};
