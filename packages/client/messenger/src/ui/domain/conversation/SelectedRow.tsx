import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { SelectionMark } from "../../lists/SelectionMark";
import { screenMargin } from "../../theme/layout";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";

export type SelectedRowProps = {
  /** The row is the person's own message: it sits on the right and has room for the checkbox already. */
  mine: boolean;
  children: ReactNode;
};

/**
 * Android's selected row in selection mode (C137): the quiet fill across the
 * whole width of the screen (out past the timeline's side margin, which is the
 * list's `screenMargin`) with the checked mark at its left. An incoming
 * message moves right to make room for the mark, by a transform, so its
 * bubble keeps its width and its lines.
 */
export function SelectedRow(props: r<SelectedRowProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const side = screenMargin(theme.layout.screenMargins, width).list;
  const { markInset, markRoom } = CONVERSATION.selection;
  return (
    <View
      style={{
        marginHorizontal: -side,
        paddingHorizontal: side,
        backgroundColor: theme.color.surface.screen.inset,
      }}
    >
      <View
        style={{
          position: "absolute",
          left: markInset,
          top: 0,
          bottom: 0,
          justifyContent: "center",
        }}
      >
        <SelectionMark kind="multi" selected />
      </View>
      <View
        style={props.mine ? null : { transform: [{ translateX: markRoom }] }}
      >
        {props.children}
      </View>
    </View>
  );
}
