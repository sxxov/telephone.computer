import { Pressable, View } from "react-native";
import { HIT_TARGET } from "../theme/scale";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { hitSlopFor } from "./hit";

/** A dot, and how wide the current page's dot stretches. */
const DOT = 8;
const CURRENT_WIDTH = 22;
const GAP = 10;

export type PageDotsProps = {
  count: number;
  /** The current page, from 0. */
  current: number;
  /** Goes to a page; each dot is a button "Page 2 of 3". */
  onSelect: (page: number) => void;
};

/**
 * The page indicator of a short pager: the current page's dot is stretched
 * and in the tint colour. Each dot is a 44 pt touch target named by its page.
 */
export function PageDots(props: r<PageDotsProps>) {
  const theme = useTheme();
  const pages = Array.from({ length: props.count }, (_, page: number) => page);
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Page"
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: GAP - 2 * theme.space.xs,
        height: HIT_TARGET,
      }}
    >
      {pages.map((page: number) => {
        const selected = page === props.current;
        return (
          <Pressable
            key={page}
            accessibilityRole="tab"
            accessibilityLabel={`Page ${String(page + 1)} of ${String(props.count)}`}
            accessibilityState={{ selected }}
            hitSlop={hitSlopFor({ width: DOT + 2 * theme.space.xs })}
            onPress={() => props.onSelect(page)}
            style={{
              paddingHorizontal: theme.space.xs,
              height: HIT_TARGET,
              justifyContent: "center",
            }}
          >
            <View
              {...HIDDEN}
              style={{
                width: selected ? CURRENT_WIDTH : DOT,
                height: DOT,
                borderRadius: DOT / 2,
                backgroundColor: selected
                  ? theme.colors.tint
                  : theme.colors.labelTertiary,
              }}
            />
          </Pressable>
        );
      })}
    </View>
  );
}
