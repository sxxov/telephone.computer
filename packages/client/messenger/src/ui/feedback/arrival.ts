import { Animation, animation } from "@expo/ui/swift-ui/modifiers";
import { MOTION_ROLES, seconds } from "../theme/motion";
import { useReducedMotionNow } from "./motionPreference";

/**
 * iOS: how a SwiftUI view animates what changes inside it when `value` changes
 * (the animation modifier takes the change of its value, so the view's
 * content changes in the same commit as the value). Never a one-frame cut
 * (T13): a slot's words replacing its placeholder cross-fade over
 * `loading.reveal`, and a row, section or pill that changes the room it takes
 * grows on one short spring (`duration.insert`).
 */

/** A slot's ink giving way to its words: the animated value is the slot's pending state, so the ink and the words cross-fade in place. Reduce Motion keeps the fade. */
export function useArrivalFade(pending: number) {
  return [
    animation(
      Animation.smooth({ duration: seconds(MOTION_ROLES.loading.reveal) }),
      pending,
    ),
  ];
}

/** Room that changes (a row count, a pill's count slot): one short spring, at once under Reduce Motion. */
export function useInsertSpring(value: number) {
  const reduced = useReducedMotionNow();
  return reduced === true
    ? []
    : [
        animation(
          Animation.smooth({ duration: seconds(MOTION_ROLES.duration.insert) }),
          value,
        ),
      ];
}
