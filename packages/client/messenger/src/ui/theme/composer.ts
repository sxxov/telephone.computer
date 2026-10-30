/**
 * The composer's own measures (OWN-2, C145), read only by the conversation's
 * composer in `src/ui/domain/conversation/composer`. Each is a decision about one
 * part of the composer; screens name none of them.
 */
export const COMPOSER = {
  ios: {
    /**
     * The system's soft edge covers the dock's whole layer and this much above the glass tops (OWN-2). The fade acts visibly only
     * in the last stretch above the glass (UL-71-SOFT-1: in a scrolled pair the row 62 to 80 pt above the glass was as crisp as at
     * rest and the row 17 to 35 pt above softened), and the timeline's end room includes this reach so the newest message at rest
     * sits above it, so the reach is the page-tone ramp's: 24 pt, which puts the newest message 8 + 24 = 32 pt above the glass, as
     * far as the art director allows. The page tone that is solid under the glass keeps words from lensing through it.
     */
    softAbove: 24,
    /** The page-tone ramp over this much above the top glass shape's top edge, solid below it (the AD's 16 to 24 pt). */
    ramp: 24,
    /**
     * The progressive blur's own length (W4-EDGE-3): the page-tone ramp's 24 pt and the last 10 pt of the controls' band, over which its strength
     * and its tone fade to clear together, so a bubble crossing the edge softens over 34 pt and is never cut by a line (the AD: at least 30 pt).
     */
    blurFade: 34,
  },
  android: {
    /** M3's text field: 56 dp tall at one line, its corners half of that kept as it grows, so a taller field is a rounded rectangle, never a stretched pill. */
    fieldHeight: 56,
    fieldRadius: 28,
    /** The reply's strip is a row of the field's tone with these corners, this far above the field. */
    stripRadius: 16,
  },
} as const;
