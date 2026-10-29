/**
 * The conversation's own measures (ui.md 3.2, 3.4), read only by the kit's
 * domain components in `src/ui/domain/conversation`. Each is a decision about
 * one part of the timeline, the inline group or the reply sheet; screens name
 * none of them.
 */
export const CONVERSATION = {
  bubble: {
    /** A bubble's padding: 9 by 13 (ui.md 3.2). */
    padV: 9,
    padH: 13,
    /** A bubble is at most this share of its row; a photo is this wide. */
    share: "78%",
    /** A photo sits this far inside its bubble; its corners away from the bubble's edge are this round. */
    photoInset: 3,
    photoInnerRadius: 8,
    /** Between the text and the time on the bubble's last line. */
    timeGap: 8,
    /** Between the time and the user's own message's mark, and the room under them. */
    metaGap: 3,
    metaPadBottom: 2,
    /** The user's own message's second tick sits over the first by this share of a glyph's width, as WhatsApp's pair does. */
    tickOverlap: 0.55,
    /** Sent and delivered ticks and the sending clock are this opaque; a read pair is fully so, which tells it apart on any fill. */
    tickQuiet: 0.62,
    /** Between a sender's name and their note. */
    nameGap: 4,
    /** A sender's name that is still being read: the placeholder line is a typical name's width (a short first name and a surname), never the id. */
    namePending: 92,
    /** The replied band's label ("Daniel already replied") while the name is still being read: one placeholder line the label's typical width, which the label then cross-fades over. */
    repliedPending: 160,
    /** The room a sparkle keeps on the line it shares. */
    sparkleRoom: 30,
    /** The sparkle on the name line's middle: this far below the bubble's padding. */
    sparkleDrop: 2,
    /**
     * A sparkle on a bubble with no name or quote line stands in the bubble's top-right corner, this far from its top: over the
     * time's column (which the words already leave free on every line) and above the time, so it takes no room from the words
     * and a late one changes no line (V9).
     */
    sparkleCorner: 3,
    /**
     * A one-line message with a sparkle gives the sparkle its own line over the time (LT-1): the sparkle's foot to the time's
     * line box. The sparkle's box is the glyph's, so the line grows with the text size.
     */
    sparkleToTime: 2,
    /** On a photo with no header, the sparkle sits in a pill this far in from the photo's corner. */
    sparkleOnPhoto: 6,
    sparklePillPad: 4,
    sparklePillRadius: 11,
    /** Between the name line and the quote, and under the quote. */
    nameToQuote: 4,
    quoteToText: 6,
    /** A photo bubble's header and caption gaps from the photo. */
    photoHeaderGap: 5,
    photoCaptionGap: 6,
  },
  title: {
    /**
     * iOS: the title's glass capsule is round at its ends, so the member count's line, in its lower half, meets the rim sooner than
     * the avatar's circle does, and the taller the capsule the nearer the lowest line is to the end cap: the line's baseline stands
     * `glassBaselineRise` above the capsule's bottom at every text size (measured at 1.0 and 1.235: 6.5 and 6.3 pt), so the trailing
     * room is the rim's inset at that baseline (`glassTrailing`) and `glassAir` more, which is 8 at the default size (the old fixed 7 and
     * one more, so the baseline's "s" clears the rim) and keeps the same air at the largest text (K-4, UL-72 CAPSULE-1: the fixed 7
     * left the "s" past the rim at 1.235).
     */
    glassBaselineRise: 6.5,
    glassAir: 1.6,
  },
  reactions: {
    /** A message's reactions at rest sit this far under its bubble, start this far in from the bubble's edge (its own side padding), and are this tall above and below their words. */
    gap: 2,
    inset: 13,
    padV: 3,
  },
  quote: {
    /** The quote's bar at its leading edge. */
    bar: 3,
    /** The quote's corners: 2 rounder than a bubble's tight corner (`radius.bubbleJoined`, 6). */
    corner: 8,
  },
  row: {
    /** The sender's avatar column of an incoming message in a group, and its gap to the bubble. */
    avatar: 36,
    avatarGap: 8,
    /** Where an incoming bubble starts in a group: after the avatar column and its gap. */
    avatarColumn: 36 + 8,
    /** The room above a row: inside a run of one sender's bubbles, and between runs. */
    runGap: 2,
    betweenRuns: 8,
  },
  swipe: {
    /** A drag starts to swipe once it has moved `startX` right, and fails once it has moved `failY` up or down (a scroll). */
    startX: 12,
    failY: 10,
    /** The Reply symbol grows in from this share of its size. */
    symbolFrom: 0.6,
    /** The Reply symbol's slot, and the air between it and the message it follows (C151: it stands beside the message, not at the row's far left). */
    symbolSlot: 32,
    symbolGap: 8,
  },
  group: {
    /** The suggestions sit this far in from the inline group's edge, concentric with it. */
    inset: 6,
    /**
     * A suggestion's text's vertical padding. The second suggestion's fade starts this far below the row's top: never
     * below its words' top (a row is as tall as its words plus this above and below, or a touch target if that is
     * less, which centres the words a little lower), so the gradient crosses the words, readable at their top and the
     * group's own tone at the row's bottom, at every text size (C137, UL-74). A share of the row's height landed below
     * the words (AD3-7 put it at 70 %, so only the row's foot changed and in light nothing seemed to).
     */
    itemPadV: 10,
  },
  strip: {
    /** The collapsed strip is at least this tall. */
    minHeight: 56,
    /** The count capsule. */
    countHeight: 32,
  },
  sheet: {
    /** iOS: the app-drawn grabber, a 32 by 4 pill in a 26 pt strip. */
    grabber: { width: 32, height: 4, area: 26 },
    /** A drag starts to move the sheet once it has gone `startY` down, and fails `failX` sideways; it rises `rise` into place. */
    drag: { startY: 8, failX: 24, rise: 32 },
  },
  selection: {
    /**
     * Android's selected row: its checkbox's touch area starts this far from the screen's edge, which puts the box
     * itself on the 16 dp margin the captions and bubbles keep (the box sits 3 dp inside its 24 dp area; AD4-12),
     * and an incoming message moves right by `markRoom` to make room for it.
     */
    markInset: 13,
    markRoom: 36,
    /** The reactions above a selected message: the room inside their capsule, around the buttons. */
    reactionsInset: 4,
  },
  float: {
    /** The composer floats this far from the screen's sides. */
    side: 12,
    /** Android: the page colour reaches this far above the composer. */
    backdropAbove: 8,
  },
} as const;

/**
 * The height of the line a sparkle takes in the corner of a bubble whose words are one line (LT-1), from the top of the bubble's
 * content: the sparkle's box stands `sparkleCorner` from the bubble's top, in its padding, and ends `sparkleToTime` above the
 * time's line. `box` is the glyph's own box at the text size, so the line grows with it.
 */
export function sparkleLine(box: number): number {
  const { padV, sparkleCorner, sparkleToTime } = CONVERSATION.bubble;
  return Math.max(0, sparkleCorner + box - padV) + sparkleToTime;
}

/**
 * The trailing room of the title's glass capsule, given the capsule's height: the rim's inset at the widest line's far corner (the
 * round end curves in by r minus the root of r squared minus the corner's offset from the centre, squared, with r half the height)
 * and the air that leaves, so the line has the same air at every text size.
 */
export function glassTrailing(height: number): number {
  const { glassBaselineRise, glassAir } = CONVERSATION.title;
  const radius = height / 2;
  const offset = Math.max(0, radius - glassBaselineRise);
  return glassAir + radius - Math.sqrt(radius * radius - offset * offset);
}
