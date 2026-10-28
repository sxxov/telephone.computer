import { useId, useMemo, useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { Stack } from "../../primitives/Stack";
import { useTheme } from "../../theme/useTheme";
import { ComposerAbove, hasAbove } from "./composer/Above";
import { ComposerRowAndroid } from "./composer/RowAndroid";
import { ComposerRowIos } from "./composer/RowIos";
import { StripSlotContext } from "./composer/stripSlot";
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
  // iOS: the reply's strip is a shape of the row's own glass container (`StripSlot`), so the system morphs it out of the field.
  const [strip, setStrip] = useState<r<ReactNode> | null>(null);
  // The row's width, until its layout says: the window less the margins it floats in, as the row's own first guess is.
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width - 2 * theme.spacing[4]);
  const namespace = useId();
  const slot = useMemo(
    () => (ios ? { width, namespace, place: setStrip } : null),
    [ios, width, namespace],
  );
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
  return (
    <StripSlotContext value={slot}>
      <Stack gap="item">
        {hasAbove(props) ? <ComposerAbove {...props} /> : null}
        <View style={props.asking === true ? { display: "none" } : undefined}>
          {ios ? (
            <ComposerRowIos
              {...row}
              strip={strip}
              namespace={namespace}
              onWidth={setWidth}
            />
          ) : (
            <ComposerRowAndroid {...row} />
          )}
        </View>
      </Stack>
    </StripSlotContext>
  );
}
