import { useContext, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { Stack } from "../../primitives/Stack";
import { useTheme } from "../../theme/useTheme";
import { ComposerAbove, hasAbove } from "./composer/Above";
import { ComposerRowAndroid } from "./composer/RowAndroid";
import { ComposerRowIos } from "./composer/RowIos";
import { FieldGrowthContext } from "./fieldGrowth";
import type { ComposerProps } from "./composer/types";

export type { ComposerProps } from "./composer/types";

/**
 * What stands above the row rides up with the field as it grows (`FieldGrowthContext`), by a layout offset in the frame the growth is
 * written: the row's own height, which the screen measures, does not change with the field.
 */
function Raised(
  props: r<{ by: SharedValue<number> | null; children: ReactNode }>,
) {
  const { by } = props;
  const style = useAnimatedStyle(() => ({ top: by === null ? 0 : -by.get() }));
  return (
    <Animated.View style={style}>
      <Stack gap="item">{props.children}</Stack>
    </Animated.View>
  );
}

/**
 * The bottom of a conversation (ui.md 3.2), floating over the timeline:
 * what the person is told (the reply's strip stands above it, in the dock's slot), what is attached, then the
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
  const grown = useContext(FieldGrowthContext);
  const ios = theme.platform === "ios";
  const row = {
    text: props.text,
    onChange: props.onChange,
    placeholder: props.placeholder,
    canSend: props.canSend,
    onSend: props.onSend,
    sendLabel: props.sendLabel,
    ...(props.focusAsks === undefined ? {} : { focusAsks: props.focusAsks }),
    ...(props.onLinesRead === undefined
      ? {}
      : { onLinesRead: props.onLinesRead }),
    ...(props.disabled === undefined ? {} : { disabled: props.disabled }),
    ...(props.pending === undefined ? {} : { pending: props.pending }),
    ...(props.attach === undefined ? {} : { attach: props.attach }),
  };
  return (
    <View>
      <Stack gap="item">
        {hasAbove(props) ? (
          <Raised by={grown?.grown ?? null}>
            <ComposerAbove {...props} />
          </Raised>
        ) : null}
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
    </View>
  );
}
