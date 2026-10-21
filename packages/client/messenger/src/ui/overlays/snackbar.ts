import { createSlot } from "./slot";

/** A short message about what just happened, and one action on it. */
export type SnackbarMessage = {
  text: string;
  action?: { label: string; onPress: () => void };
};

/** The message on screen; `SnackbarHost` draws it. */
export const snackbarSlot = createSlot<SnackbarMessage>();

/** How far a screen's own bottom bar reaches up from the window's bottom edge; none when no screen has one. */
export const snackbarLiftSlot = createSlot<number>();

/**
 * The app's snackbar, from anywhere: `snackbar.notify("Saved", { action })`.
 * The host mounted once at the root (UL-14) draws it.
 */
export const snackbar = {
  notify(
    text: string,
    options: r<{ action?: SnackbarMessage["action"] }> = {},
  ) {
    snackbarSlot.show({
      text,
      ...(options.action === undefined ? {} : { action: options.action }),
    });
  },
  /**
   * The screen has a bar of its own at the bottom (the composer) that reaches
   * `height` up from the window's bottom edge with the keyboard down, and rides
   * up on the keyboard: snackbars rest above it, and above the keyboard, not
   * over either. Returns the way to stop, for the screen to call when it goes.
   */
  liftAbove(height: number): () => void {
    snackbarLiftSlot.show(height);
    return () => snackbarLiftSlot.clear();
  },
};
