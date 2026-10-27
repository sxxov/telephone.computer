/**
 * The composer's own measures (OWN-2, C145), read only by the conversation's
 * composer in `src/ui/domain/conversation/composer`. Each is a decision about one
 * part of the composer; screens name none of them.
 */
export const COMPOSER = {
  ios: {
    /**
     * The system's soft edge covers the dock's whole layer and this much above the glass tops (OWN-2). The system fades
     * from nothing at the top of its container to the page tone at the bottom, evenly, so with 16 pt above the glass the
     * glass top sat at a fifth of the fade and text still read through it (measured on the Simulator, UL-65); at 72 pt the
     * strip's top sits at a third and the groups behind it are a smear, the field's top at about half.
     */
    softAbove: 72,
    /** The page-tone ramp over this much above the top glass shape's top edge, solid below it (the AD's 16 to 24 pt). */
    ramp: 24,
  },
  android: {
    /** M3's text field: 56 dp tall at one line, its corners half of that kept as it grows, so a taller field is a rounded rectangle, never a stretched pill. */
    fieldHeight: 56,
    fieldRadius: 28,
    /** The reply's strip is a row of the field's tone with these corners, this far above the field. */
    stripRadius: 16,
  },
} as const;
