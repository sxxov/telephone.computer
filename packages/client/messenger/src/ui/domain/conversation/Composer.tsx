import { View, type LayoutChangeEvent } from "react-native";
import { Stack } from "../../primitives/Stack";
import { useTheme } from "../../theme/useTheme";
import { ComposerAbove, hasAbove } from "./composer/Above";
import { ComposerRowAndroid } from "./composer/RowAndroid";
import { ComposerRowIos } from "./composer/RowIos";
import type { ComposerProps } from "./composer/types";

export type { ComposerProps } from "./composer/types";

/**
 * The bottom of a conversation (ui.md 3.2), floating over the timeline:
 * the reply's strip, what the person is told, what is attached, then the
 * row: Attach (a menu of what the chat takes), the growing field with the
 * refine glyph, and Send. Send is off until there is something to send, and
 * sending is always a tap on it; there is no microphone. On iOS the row's
 * pieces are one Liquid Glass group, on Android Material's own pieces on a
 * tonal field; the screen cannot tell. While the reply sheet's Ask field is
 * in use (`asking`) the row gives way to it and stays mounted, so its draft
 * and host keep their state (DR-17).
 */
export function Composer(props: r<ComposerProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const row = {
    text: props.text,
    onChange: props.onChange,
    placeholder: props.placeholder,
    canSend: props.canSend,
    onSend: props.onSend,
    sendLabel: props.sendLabel,
    ...(props.disabled === undefined ? {} : { disabled: props.disabled }),
    ...(props.pending === undefined ? {} : { pending: props.pending }),
    ...(props.attach === undefined ? {} : { attach: props.attach }),
  };
  const slot = props.strip !== undefined && props.strip !== null;
  return (
    <View>
      <Stack gap="item">
        {hasAbove(props) ? <ComposerAbove {...props} /> : null}
        <View
          style={props.asking === true ? { display: "none" } : undefined}
          {...(props.onRowHeight === undefined
            ? {}
            : {
                onLayout: (event: r<LayoutChangeEvent>) =>
                  props.onRowHeight?.(event.nativeEvent.layout.height),
              })}
        >
          {ios ? <ComposerRowIos {...row} /> : <ComposerRowAndroid {...row} />}
        </View>
      </Stack>
      {slot ? (
        // The slot: above the dock's own content, out of its flow, so the dock's height (and the list's padding) never contains the strip or the sheet.
        // Its gap above the row is its own padding (none where the row gives way to the sheet's Ask field).
        <View
          pointerEvents="box-none"
          onLayout={(event: r<LayoutChangeEvent>) =>
            props.onSlotLayout?.(event.nativeEvent.layout.height)
          }
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: "100%",
            paddingBottom: props.asking === true ? 0 : theme.layout.item,
          }}
        >
          {props.strip}
        </View>
      ) : null}
    </View>
  );
}
