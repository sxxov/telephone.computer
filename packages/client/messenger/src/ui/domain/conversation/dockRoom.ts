import type { SharedValue } from "react-native-reanimated";

/**
 * What the conversation's dock holds above the composer's row, as the kit draws it (UL-71): the one value the room is, and the
 * strip's own room. The screen owns both and writes `room` only in the moves of its dock (`features/conversation/dock.ts`);
 * the strip, the soft edge and the page's tone are drawn as functions of it, in the frame it is written.
 */
export type DockRoom = {
  /** The room the dock holds above the row now: 0, the strip's room or the sheet's. */
  room: SharedValue<number>;
  /** The strip's own room (its height and the gap above the row), 0 until its host has laid itself out. */
  stripRoom: SharedValue<number>;
};

/**
 * The strip's look as a function of the room alone, so it is never drawn except in the frame the room is written: clear at no
 * room and whole at its own, rising from its height below by a layout offset (not a transform: a glass host under a transform
 * stayed where its spring left it, UL-71-PUSH-6 N5). Reduce Motion: no travel, a fade.
 */
export function stripLook(
  room: number,
  stripRoom: number,
  still: boolean,
): { opacity: number; top: number } {
  "worklet";
  const whole = stripRoom > 0 ? Math.min(1, Math.max(0, room / stripRoom)) : 0;
  return {
    opacity: whole,
    top: still ? 0 : stripRoom - Math.min(room, stripRoom),
  };
}
