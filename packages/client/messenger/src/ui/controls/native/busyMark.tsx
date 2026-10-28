import { LoadingIndicator } from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import type { ColorValue } from "react-native";

/** M3 Expressive's loading indicator draws its shape in about 80 % of its box (`marks.ts`). */
const INK_SHARE = 0.8;

/**
 * The loading indicator of a busy Android control (K-5): the one every other
 * Android loader in the kit draws, with its shape `ink` tall, in the control's
 * own content colour. It is drawn over the control's content, which is laid out
 * unseen, so the control keeps its width and its glyph's room.
 */
export function BusyMark(props: r<{ ink: number; color: ColorValue }>) {
  const box = props.ink / INK_SHARE;
  return (
    <LoadingIndicator color={props.color} modifiers={[composeSize(box, box)]} />
  );
}
