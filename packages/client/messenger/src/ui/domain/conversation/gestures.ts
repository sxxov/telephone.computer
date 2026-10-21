// The conversation's gestures as numbers (C137): how far a message follows a
// swipe to reply and when it replies, and how far the reply sheet follows a
// drag down and when it shrinks back. They run on the UI thread inside
// gesture-handler callbacks (hence `"worklet"`), so a busy JavaScript thread
// never stutters them.
import {
  SHEET_COLLAPSE_DRAG,
  SHEET_FLICK_MIN,
  SHEET_FLICK_SPEED,
  SWIPE_REPLY_AT,
  SWIPE_REPLY_MAX,
} from "../../../limits";

/** Past the reply distance a message follows the finger by this share only, so it feels held. */
const HELD = 0.35;

/** How far a message moves right for a drag of `dx`: with the finger up to the reply distance, then held, never past the most. */
export function swipeOffset(dx: number): number {
  "worklet";
  if (dx <= 0) return 0;
  if (dx <= SWIPE_REPLY_AT) return dx;
  return Math.min(
    SWIPE_REPLY_MAX,
    SWIPE_REPLY_AT + (dx - SWIPE_REPLY_AT) * HELD,
  );
}

/** Whether a drag right has reached the reply distance: the haptic plays as it does, and a release then replies. */
export function swipeReplies(dx: number): boolean {
  "worklet";
  return dx >= SWIPE_REPLY_AT;
}

/** How far the reply symbol behind the message has come in, from 0 to 1. */
export function swipeProgress(dx: number): number {
  "worklet";
  return Math.min(1, Math.max(0, dx / SWIPE_REPLY_AT));
}

/** How far the sheet moves down for a drag of `dy`: with the finger, and not up past where it rests. */
export function sheetOffset(dy: number): number {
  "worklet";
  return Math.max(0, dy);
}

/**
 * Whether a released drag of the sheet shrinks it back: far enough down
 * (about 300 points), or a flick down that moved a little, as a platform sheet
 * takes one. `vy` is in points per second, as gesture-handler reports it.
 */
export function sheetCollapses(dy: number, vy: number): boolean {
  "worklet";
  return (
    dy >= SHEET_COLLAPSE_DRAG ||
    (vy >= SHEET_FLICK_SPEED && dy >= SHEET_FLICK_MIN)
  );
}
