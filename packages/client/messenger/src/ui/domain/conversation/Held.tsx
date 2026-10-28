import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../../theme/useTheme";

/**
 * Where a timeline row stands while the reply sheet holds a message (§0 R-9):
 * `held` is the message the sheet answers, which rests just over the sheet and is
 * dimmed with every other row above it (UL-71-BAND-1: a message lit over the dim,
 * its bottom corners cut by the page's soft edge, read as a half-lit shelf; until
 * the owner decides a lifted target it takes the same scrim); `dimmed` rows
 * above it are drawn under the modal scrim; `covered` rows after it, which the
 * sheet covers, keep their place but are not drawn or touched, and carry no
 * scrim of their own: the composer's dock dims everything under the sheet
 * with its one scrim, and a second one here stacked a darker band over it
 * (AD1-32); `none` while nothing is held.
 */
export type HeldPlace = "none" | "held" | "dimmed" | "covered";

/** The modal scrim over or under a row: the long-press menu's dimming (R3-26). */
function Scrim() {
  const theme = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: theme.color.scrim.modal },
      ]}
    />
  );
}

/**
 * One timeline row inside the list's side margins, with the hold's scrim. The
 * row spans the list's width, so the scrim reaches the screen's edges; the
 * row's own content keeps the margins.
 */
export function Held(
  props: r<{ place: HeldPlace; side: number; children: ReactNode }>,
) {
  const { place } = props;
  const content = (
    <View style={{ paddingHorizontal: props.side }}>{props.children}</View>
  );
  if (place === "none") return content;
  if (place === "covered")
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View style={{ opacity: 0 }}>{content}</View>
      </View>
    );
  return (
    <View>
      {content}
      <Scrim />
    </View>
  );
}
