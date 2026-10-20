import type { IconName } from "../icons";

/**
 * The words every kit component's props share (ui-library.md §5.2). A
 * component takes roles, never a colour, a number for a visual size, or a
 * value one platform would ignore.
 */

/** The visual weight of an action: the one primary of a screen, the rest secondary, quiet ones tertiary. */
export type Emphasis = "primary" | "secondary" | "tertiary";

/** The meaning an action's colour carries: a loss is `destructive`. */
export type ActionTone = "default" | "destructive";

/**
 * The spacing roles a screen may name (theme `layout`): `item` inside a group,
 * `section` between groups, `screenMargin` the platform's side margin,
 * `actionArea` around a bottom action. The kit resolves each per platform.
 */
export type SpaceRole =
  "none" | "item" | "section" | "screenMargin" | "actionArea";

/** A space role per side; a side left out takes none. */
export type Sides = {
  top?: SpaceRole;
  bottom?: SpaceRole;
  /** Both the start and the end. */
  horizontal?: SpaceRole;
  /** Both the top and the bottom. */
  vertical?: SpaceRole;
};

/**
 * Where a component sits in its parent, by role only (§5.2): the space
 * outside it, whether it fills what its parent leaves, and how it lines up
 * across its parent. Nothing here changes how the component itself looks.
 */
export type Layout = {
  margin?: SpaceRole | Sides;
  /** `fill` takes the room the parent leaves; by default a component takes its own size. */
  flex?: "fill";
  align?: "start" | "center" | "end" | "stretch";
};

/** Where an item sits in a group: its index and the group's length. */
export type Segment = { index: number; count: number };

/** A labelled action a component draws as one of its own buttons. */
export type Action = {
  label: string;
  onPress: () => void;
  icon?: IconName;
  /** What a screen reader says when the label is not enough: "Remove Aisha". */
  accessibilityLabel?: string;
  disabled?: boolean;
  busy?: boolean;
};

/**
 * An item of a menu, the bar's overflow menu or a context menu. Items with
 * the same `group` are drawn together, apart from the rest.
 */
export type MenuItem = {
  key: string;
  label: string;
  icon?: IconName;
  /** The picked item of a single-choice menu: the system's checkmark (§0 R-5). */
  selected?: boolean;
  tone?: ActionTone;
  group?: string;
  disabled?: boolean;
};
