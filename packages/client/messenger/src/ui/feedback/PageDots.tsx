import { Pressable, View } from "react-native";
import { HIDDEN } from "../components/a11y";
import { hitSlopFor } from "../components/hit";
import { pressFeedback } from "../components/press";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";

export type PageDotsProps = {
  count: number;
  /** The page shown, from 0. */
  selected: number;
  onChange: (page: number) => void;
};

/** One dot: a tab named by its page, in the accent when its page is shown and quiet otherwise. */
function Dot(
  props: r<{
    page: number;
    count: number;
    selected: boolean;
    onPress: () => void;
  }>,
) {
  const theme = useTheme();
  const dot = marks(theme).dot;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={`Page ${String(props.page + 1)} of ${String(props.count)}`}
      accessibilityState={{ selected: props.selected }}
      hitSlop={hitSlopFor(theme, { height: dot.pitch })}
      onPress={props.onPress}
      {...pressFeedback(
        theme,
        {
          width: dot.pitch,
          height: dot.pitch,
          alignItems: "center",
          justifyContent: "center",
        },
        { borderless: true },
      )}
    >
      <View
        {...HIDDEN}
        style={{
          width: dot.size,
          height: dot.size,
          borderRadius: theme.radius.control,
          backgroundColor: props.selected
            ? theme.color.accent.fill
            : theme.color.text.tertiary,
        }}
      />
    </Pressable>
  );
}

/**
 * The page indicator of a short pager, as the platforms draw their own: a
 * row of round dots, the shown page's in the accent and the rest quiet, the
 * same on both platforms. A dot goes to its page.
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
        minHeight: theme.size.hit,
      }}
    >
      {pages.map((page: number) => (
        <Dot
          key={page}
          page={page}
          count={props.count}
          selected={page === props.selected}
          onPress={() => props.onChange(page)}
        />
      ))}
    </View>
  );
}
