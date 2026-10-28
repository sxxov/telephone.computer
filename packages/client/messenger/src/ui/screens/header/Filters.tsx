import { View } from "react-native";
import { ChipBar, type ChipBarProps } from "../../controls/ChipBar";
import { Arriving, useCoverReveal } from "../reveal/coverReveal";

/**
 * The filter pills under the search. While their counts and Spaces are still being read (`pending`) the bar keeps its
 * row, laid out from the first frame at its final height with its pills hidden, and the pills fade in once they are
 * known (OWN-6, T13): no placeholder pill promises a width the pills that come do not have (the art director's Chats
 * checks: a pill's width is its name's and its count's, and neither is known until they are), so the row is simply
 * reserved. A bar still hidden takes no touch and is hidden from a screen reader.
 */
export function Filters(props: r<{ bar: ChipBarProps; pending: boolean }>) {
  const reveal = useCoverReveal(props.pending);
  const waiting = reveal.covering;
  return (
    <View
      pointerEvents={waiting ? "none" : "auto"}
      accessibilityElementsHidden={waiting}
      importantForAccessibility={waiting ? "no-hide-descendants" : "auto"}
    >
      <Arriving progress={reveal.progress}>
        <ChipBar {...props.bar} />
      </Arriving>
    </View>
  );
}
