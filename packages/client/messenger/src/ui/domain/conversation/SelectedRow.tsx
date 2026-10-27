import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { SelectionMark } from "../../lists/SelectionMark";
import { screenMargin } from "../../theme/layout";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";

export type SelectedRowProps = {
  /** The row is the person's own message: it sits on the right and has room for the checkbox already. */
  mine: boolean;
  /** An incoming message has the sender's avatar column before its bubble (a group chat). */
  avatar?: boolean;
  /**
   * What stands above the message in the selected row: the reactions. It is
   * the row's own part, over the message row, so it never shares a line with
   * the bubble (the bubble's slot is a line, AD2-12), and it starts where the
   * bubble does.
   */
  above?: ReactNode;
  children: ReactNode;
};

/**
 * Android's selected row in selection mode (C137): the quiet fill across the
 * whole width of the screen (out past the timeline's side margin, which is the
 * list's `screenMargin`) with the checked mark at its left, level with the
 * message. An incoming message moves right to make room for the mark, by a
 * transform, so its bubble keeps its width and its lines; the reactions above
 * it (`above`) move with it.
 */
export function SelectedRow(props: r<SelectedRowProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const side = screenMargin(theme.layout.screenMargins, width).list;
  const { markInset, markRoom } = CONVERSATION.selection;
  const moved = props.mine ? null : { transform: [{ translateX: markRoom }] };
  // An incoming bubble starts after its avatar column: the reactions start there too.
  const reactionsStart =
    props.mine || props.avatar !== true ? 0 : CONVERSATION.row.avatarColumn;
  return (
    <View
      style={{
        marginHorizontal: -side,
        backgroundColor: theme.state.selectedBand[theme.scheme],
      }}
    >
      {props.above === undefined ? null : (
        <View
          style={[
            moved,
            { paddingHorizontal: side, paddingLeft: side + reactionsStart },
          ]}
        >
          {props.above}
        </View>
      )}
      <View>
        {/* The row reaches the screen's edge, so the mark's offset from it puts the box on the margin (AD4-12). */}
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
        <View style={[moved, { paddingHorizontal: side }]}>
          {props.children}
        </View>
      </View>
    </View>
  );
}
