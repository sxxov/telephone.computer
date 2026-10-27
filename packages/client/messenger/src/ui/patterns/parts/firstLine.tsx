import type { ReactNode } from "react";
import { View } from "react-native";
import { Text } from "../../primitives/Text";
import type { TypeStyleName } from "../../theme/typeStyles";

/** A zero-width character: a strut one line of the words tall, at the size the person reads at. */
const STRUT = "​";

/**
 * A glyph centred on the first line of the words beside it: a strut one line
 * of `textStyle` tall (so it follows the text size), with the glyph centred
 * on it. A glyph beside wrapping text lines up with the first line, never
 * floats between the lines (AD0-95, AD1-12).
 */
export function FirstLine(
  props: r<{ textStyle: TypeStyleName; children: ReactNode }>,
) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text textStyle={props.textStyle}>{STRUT}</Text>
      {props.children}
    </View>
  );
}
