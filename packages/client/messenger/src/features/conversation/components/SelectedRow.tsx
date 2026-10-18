import type { ReactNode } from "react";
import { View } from "react-native";
import { SelectMark } from "../../../ui/components/SelectMark";
import { useTheme } from "../../../ui/theme/useTheme";

/** How far an incoming row moves right in selection mode, to make room for the checkbox at its left. */
const CHECK_ROOM = 36;

/**
 * Android's selected row (C137): a grey highlight across the whole width of
 * the screen (out past the timeline's side padding) with Material's checkbox,
 * checked, at its left. An incoming message moves right to make room for it,
 * by a transform, so its bubble keeps its width and its lines; the user's own
 * message on the right has room already.
 */
export function SelectedRow(props: r<{ mine: boolean; children: ReactNode }>) {
  const theme = useTheme();
  const side = theme.space.lg;
  return (
    <View
      style={{
        marginHorizontal: -side,
        paddingHorizontal: side,
        backgroundColor: theme.tokens.accent,
      }}
    >
      <View
        style={{
          position: "absolute",
          left: theme.space.sm,
          top: 0,
          bottom: 0,
          justifyContent: "center",
        }}
      >
        <SelectMark checked standalone />
      </View>
      <View
        style={props.mine ? null : { transform: [{ translateX: CHECK_ROOM }] }}
      >
        {props.children}
      </View>
    </View>
  );
}
