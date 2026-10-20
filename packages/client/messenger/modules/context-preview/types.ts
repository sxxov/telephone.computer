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
  destructive?: boolean;
};

export type ContextPreviewProps = {
  actions: readonly ContextAction[];
  /** The corner radius of the lifted child, in points: the bubble's own. */
  cornerRadius: number;
  onActionChosen: (event: r<KeyEvent>) => void;
  style?: StyleProp<ViewStyle>;
  /** The view that is lifted: the first child. */
  children: ReactNode;
};
