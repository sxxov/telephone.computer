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

/** A covered row is in its place and not drawn. */
const COVERED = { opacity: 0 } as const;

/**
 * One timeline row inside the list's side margins. The row spans the list's width; the row's own content keeps the margins.
 * The row's tree is the same whether it is covered or not, so its bubble is never mounted again when the sheet goes: a
 * bubble that was rebuilt in the closing's frame drew its name and time and no words (UL-71-PUSH-6 N4).
 */
export function Held(
  props: r<{ place: HeldPlace; side: number; children: ReactNode }>,
) {
  const covered = props.place === "covered";
  return (
    <View
      pointerEvents={covered ? "none" : "auto"}
      accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
    >
      <View style={covered ? COVERED : undefined}>
        <View style={{ paddingHorizontal: props.side }}>{props.children}</View>
      </View>
    </View>
  );
}
