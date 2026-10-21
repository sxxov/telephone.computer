/**
 * The measures of a message's photo, a named file, and the chat title in the
 * bar (ui.md 3.2), read only by the kit's domain components in
 * `src/ui/domain/conversation`. Screens name none of them.
 */
export const MEDIA = {
  photo: {
    /** The photo's frame in its bubble: 4:3 (width over height). */
    aspect: 4 / 3,
    pill: {
      /** The time pill sits this far in from the photo's corner. */
      inset: 6,
      /** Its own corner is concentric with the photo's, and never squarer than this. */
      minRadius: 6,
      /** Its padding around the time. */
      padH: 7,
      padV: 2,
    },
  },
  title: {
    /**
     * The chat's title in the bar takes at most this share of the screen's
     * width, so a long name stops short of the back button and its label and
     * of the Search button.
     */
    share: 0.55,
  },
} as const;
