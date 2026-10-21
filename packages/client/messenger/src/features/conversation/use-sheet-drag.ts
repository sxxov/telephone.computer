/** Where the sheet may reach, from the screen's height and what is around it. */
type Room = {
  /** The window's height. */
  window: number;
  /** The status bar and the app bar above the timeline. */
  above: number;
  /** The composer's area below the sheet, from the screen's bottom. */
  below: number;
  /** The keyboard's height while it is up; 0 while it is down. */
  keyboard: number;
};

/** The least the sheet is given, so its handle, message and Ask field always show. */
const LEAST = 200;
/** With the keyboard down the sheet takes at most this share of the window: about half the screen (C132). */
const MOST_SHARE = 0.6;

/**
 * How tall the sheet may be: what is left between the app bar and the
 * composer (above the keyboard while it is up), and at most about half the
 * screen while the keyboard is down, so the timeline shows above it. Its
 * suggestions scroll inside it when they need more.
 *
 * @public Used by the conversation and by the sheet's unit tests.
 */
export function sheetRoom(room: r<Room>): number {
  const left = room.window - room.above - room.below - room.keyboard;
  const most =
    room.keyboard > 0 ? left : Math.min(left, room.window * MOST_SHARE);
  return Math.max(LEAST, Math.round(most));
}
