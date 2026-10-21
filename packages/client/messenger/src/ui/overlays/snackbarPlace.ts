/** What decides where the snackbar rests, all measured up from the window's bottom edge. */
type SnackbarPlace = {
  /** The system's bottom inset (the home indicator or the navigation bar). */
  inset: number;
  /** How far a screen's own bottom bar reaches up with the keyboard down (`snackbar.liftAbove`); 0 for none. */
  lift: number;
  /** The keyboard's height; 0 while it is down. */
  keyboard: number;
};

/**
 * How far above the window's bottom edge the snackbar rests. With the
 * keyboard down: above the system's bar and a screen's bottom bar. With the
 * keyboard up: above the keyboard, and above the screen's bottom bar, which
 * rides on the keyboard (the composer) instead of standing on the inset, so
 * only what it reaches over the inset is added.
 */
export function snackbarBottom(place: r<SnackbarPlace>): number {
  if (place.keyboard > 0)
    return place.keyboard + Math.max(place.lift - place.inset, 0);
  return Math.max(place.inset, place.lift);
}
