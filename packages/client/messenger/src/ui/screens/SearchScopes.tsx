import type { ReactElement } from "react";
import { useWindowDimensions, View } from "react-native";
import { ChipBar, type ChipBarProps } from "../controls/ChipBar";
import { screenMargin } from "../theme/layout";
import { useTheme } from "../theme/useTheme";

type SearchScopesProps = {
  /** The scopes (All, Messages, Memories): one chosen, as filter pills. */
  scopes: Omit<ChipBarProps, "add">;
  /** The control at the row's end: Sort, which opens the platform's menu. */
  trailing?: ReactElement;
};

/**
 * Search's scopes over its results, on both platforms: the same scrolling
 * filter pills as the Spaces on Chats (§0 R-7: filters are pills, never a
 * segmented control or tabs; AD0-39), the chosen one in the accent, and
 * Sort at the row's end. It sits where the results' controls go, inside the
 * screen margins; the pills scroll from the screen's edge with the first
 * one on the margin, as every pill bar does, and pass under nothing.
 */
export function SearchScopes(props: r<SearchScopesProps>) {
  const theme = useTheme();
  const margin = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  ).list;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.layout.item,
      }}
    >
      {/* The pill bar runs from the screen's edge and pads its own first pill onto the margin. */}
      <View style={{ flex: 1, marginStart: -margin }}>
        <ChipBar {...props.scopes} />
      </View>
      {props.trailing}
    </View>
  );
}
