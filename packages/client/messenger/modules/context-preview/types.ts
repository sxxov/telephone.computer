import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

// The props of the module's view, apart from its component so tests can type
// samples against them without JSX (tests/client/messenger/context-preview).

/** The key of the action that was chosen. */
type KeyEvent = { nativeEvent: { key: string } };

/** One action of the menu. */
export type ContextAction = {
  key: string;
  title: string;
  /** An SF Symbol name. */
  systemImage?: string;
  /** An emoji drawn as the action's image: neighbouring actions of one group that all have one are a palette, one row of emoji. */
  emoji?: string;
  destructive?: boolean;
  /** Drawn dimmed; the menu does not report a choice of it. */
  disabled?: boolean;
  /** Drawn with the system's checkmark: the person's own reaction, a picked choice. */
  picked?: boolean;
  /** A second line under the title. */
  detail?: string;
  /** Neighbouring actions with the same group are one inline section, set apart by a divider. */
  group?: string;
  /** The title of the section a group makes (the first action's). */
  groupTitle?: string;
};

/** The four corner radii of the lifted child, in points. */
type ContextCorners = {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
};

export type ContextPreviewProps = {
  actions: readonly ContextAction[];
  /** The corners of the lifted child: the bubble's own four, its tail corner tighter than the rest. */
  cornerRadii: ContextCorners;
  /**
   * The `nativeID` of a view that is part of the lifted content but sits outside it (a message's reactions, under
   * its bubble): it is lifted with the content as one piece and hidden with it, and the menu opens under it.
   */
  attachedId?: string;
  /** The `nativeID` of the view the menu stays above (the composer's dock): the lifted group moves up to clear it. */
  clearOfId?: string;
  onActionChosen: (event: r<KeyEvent>) => void;
  style?: StyleProp<ViewStyle>;
  /** The view that is lifted: the first child. */
  children: ReactNode;
};
