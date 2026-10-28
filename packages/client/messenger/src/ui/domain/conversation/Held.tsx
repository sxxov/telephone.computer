import type { ReactNode } from "react";
import { View } from "react-native";

/**
 * Where a timeline row stands while the reply sheet holds a message (§0 R-9): `covered` rows after the held message, which the
 * sheet covers, keep their place but are not drawn or touched; every other row is as it is, and the one even dim over the page
 * is the composer dock's scrim (`ComposerDock`), not a scrim row by row: a scrim per row left the gaps between rows and the
 * timeline's end room lit for the frames before the hold had placed the message (UL-71-PUSH-3, the opening's first dim frame).
 * `none` while nothing is held.
 */
export type HeldPlace = "none" | "covered";

/**
 * One timeline row inside the list's side margins. The row spans the list's width; the row's own content keeps the margins.
 */
export function Held(
  props: r<{ place: HeldPlace; side: number; children: ReactNode }>,
) {
  const content = (
    <View style={{ paddingHorizontal: props.side }}>{props.children}</View>
  );
  if (props.place === "none") return content;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={{ opacity: 0 }}>{content}</View>
    </View>
  );
}
