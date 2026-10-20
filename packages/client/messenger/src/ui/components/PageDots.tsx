import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { hitSlopFor } from "./hit";
import { pressFeedback } from "./press";

/** A dot: all are the same, as the platforms' own page indicators draw them. */
const DOT = 8;
const GAP = 10;

export type PageDotsProps = {
  count: number;
  /** The current page, from 0. */
  current: number;
  /** Goes to a page; each dot is a button "Page 2 of 3". */
  onSelect: (page: number) => void;
};

/**
 * @deprecated Use the kit's `PageDots` (`src/ui/feedback`, UL-15). Kept until the screen cards move its users.
 *
 * The page indicator of a short pager, drawn as the platform draws its own:
 * a row of round dots, the current page's in the tint colour and the rest
 * quiet. A dot goes to its page, is a touch target named by it, and dims (iOS)
 * or ripples (Android) while pressed.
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
        height: theme.size.hit,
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
            hitSlop={hitSlopFor(theme, { width: DOT + 2 * theme.space.xs })}
            onPress={() => props.onSelect(page)}
            {...pressFeedback(
              theme,
              {
                paddingHorizontal: theme.space.xs,
                height: theme.size.hit,
                justifyContent: "center",
              },
              { borderless: true },
            )}
          >
            <View
              {...HIDDEN}
              style={{
                width: DOT,
                height: DOT,
                borderRadius: DOT / 2,
                backgroundColor: selected
                  ? theme.tokens.primary
                  : theme.tokens.subtle,
              }}
            />
          </Pressable>
        );
      })}
    </View>
  );
}
