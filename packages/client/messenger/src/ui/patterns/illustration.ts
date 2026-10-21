import * as parts from "./art/parts";

/**
 * The pieces an illustration is drawn from (ui-library.md §7.8, DC-28): its
 * frame scaled to the phone's width (`ArtFrame`, `useArtScale`), discs, app
 * logos, text bars, rows and columns, panels, chat bubbles and soft rings,
 * each at a place in the 350 by 280 design. Pictures hold no words and are
 * decoration. One namespace, so the parts keep their names (`Art.Row` is not
 * the list's `Row`).
 */
export const Art = parts;
