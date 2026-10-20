import { createSlot } from "./slot";

/** A short message about what just happened, and one action on it. */
export type SnackbarMessage = {
  text: string;
  action?: { label: string; onPress: () => void };
};

/** The message on screen; `SnackbarHost` draws it. */
export const snackbarSlot = createSlot<SnackbarMessage>();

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
};
