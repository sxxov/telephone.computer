import type { StyleProp, ViewStyle } from "react-native";

// The props of the module's view, apart from its component so tests can type
// samples against them without JSX (tests/client/messenger/segmented-control).

/** The key of the segment that was chosen. */
type KeyEvent = { nativeEvent: { key: string } };

/** One choice: the key it reports and the title it shows. */
type Segment = { key: string; title: string };

export type SegmentedControlViewProps = {
  segments: readonly Segment[];
  /** The key of the chosen segment. */
  selected: string;
  /** The titles' size in points, at the text size now on the device. */
  fontSize: number;
  /** The chosen title's weight; every other title is regular, as the system draws them. */
  fontWeight: "regular" | "medium" | "semibold" | "bold";
  /** The appearance the control is drawn in. */
  scheme: "light" | "dark";
  onSegmentChosen: (event: r<KeyEvent>) => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};
