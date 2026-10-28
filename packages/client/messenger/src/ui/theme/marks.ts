import { SPACING } from "./layout";
import { ANDROID_SIZES, IOS_SIZES, type Sizes } from "./sizes";
import type { Theme } from "./theme";

/**
 * Component roles of the identity and feedback kit (ui-library.md §5.5,
 * §7.6, §7.7): what an avatar, a tile, a badge, a callout and an indicator
 * draw at, per platform. Only this file holds their numbers; the components
 * read roles.
 */

type AvatarRole = keyof Sizes["avatar"];

/** What an avatar of one size draws inside and at its corners. */
type AvatarMarks = {
  /** The avatar's own size. */
  size: number;
  /** The monogram's initials: a fixed size, as the avatar does not grow with the text. */
  initials: number;
  /** A Space's glyph on its colour. */
  glyph: number;
  /** A mark at a corner: the network badge, the remove mark, the (+) of R3-47; its ring included. */
  corner: number;
  /** The glyph inside the remove and add marks. */
  cornerGlyph: number;
  /** The logo inside a network badge at the corner, inside its ring. */
  cornerLogo: number;
  /** Where a corner mark sits: its centre on the circle's edge, at 45°. */
  cornerOffset: number;
};

export type MarkRoles = {
  avatar: Record<AvatarRole, AvatarMarks>;
  /** The initials' weight. */
  initialsWeight: "600";
  /** The ring of the colour behind a corner mark, so it reads as cut out of the avatar. */
  ring: number;
  /** A network badge drawn on its own (ui.md 1.8: the 16 px badge), and the logo inside its ring. */
  networkBadge: { size: number; logo: number };
  /** An unread count: its smallest height (it grows with the text) and the room beside the number. */
  count: { height: number; padding: number };
  /** A page indicator's dot and the distance from one dot's centre to the next. */
  dot: { size: number; pitch: number };
  /** The small spinner beside words and the large one alone. */
  spinner: { small: number; large: number };
  /**
   * The large spinner's room around its ink and its label (UL-64 closing check, T4): the visible gap from the
   * indicator's ink to the label's cap is `inkToCap`, and the group has `room` of the page above its ink and below the
   * label's descender, equal and kept while the loader is idle. `inkSlack` is the empty margin inside the indicator's
   * box, `labelLead` the space from the label's line top to its cap and `labelTrail` from its descender to the line's
   * bottom, as each platform draws them at the default text size: the layout takes them out of the gaps.
   */
  spinnerLarge: {
    inkToCap: number;
    room: number;
    inkSlack: number;
    labelLead: number;
    labelTrail: number;
  };
  /**
   * Inside a callout: its padding, the icon's gap to the words, the gap
   * between its parts, and the shape of its picture until the picture says
   * its own (width over height).
   */
  callout: {
    padding: number;
    iconGap: number;
    gap: number;
    mediaAspect: number;
  };
  /** Between "Step 2 of 4" and its bar. */
  stepGap: number;
  /**
   * How far a callout's quiet actions are pulled back so their labels start
   * on its words' edge and the card's bottom matches its top (AD0-119): an
   * Android text button's own side padding (12 dp at XS) and the room its
   * 48 dp target leaves under the label; none on iOS, whose glass pills
   * already line up.
   */
  calloutActions: { start: number; bottom: number };
};

/** The share of an avatar its initials and a Space's glyph take (today's look). */
const INITIALS_SHARE = 0.35;
const GLYPH_SHARE = 0.5;
const CORNER_GLYPH_SHARE = 0.6;
/** The ring round a corner mark. */
const RING = 2;
/** A network badge on its own: the 16 px of ui.md 1.8. */
const NETWORK_BADGE = 16;
/** From a circle's box corner to its edge at 45°, as a share of the radius: 1 − 1/√2. */
const EDGE_AT_45 = 1 - Math.SQRT1_2;

/** The corner mark by avatar role: the 16 px network badge of ui.md 1.8, larger on the strip and the header. */
const CORNER: Record<AvatarRole, number> = {
  inline: 14,
  list: 16,
  chatRow: 16,
  strip: 20,
  header: 28,
  bar: 14,
};

function marksOf(size: number, corner: number): AvatarMarks {
  return {
    size,
    initials: Math.round(size * INITIALS_SHARE),
    glyph: Math.round(size * GLYPH_SHARE),
    corner,
    cornerGlyph: Math.round(corner * CORNER_GLYPH_SHARE),
    cornerLogo: corner - 2 * RING,
    cornerOffset: Math.round((size / 2) * EDGE_AT_45 - corner / 2),
  };
}

function avatarMarks(
  sizes: r<Record<AvatarRole, number>>,
): Record<AvatarRole, AvatarMarks> {
  return {
    inline: marksOf(sizes.inline, CORNER.inline),
    list: marksOf(sizes.list, CORNER.list),
    chatRow: marksOf(sizes.chatRow, CORNER.chatRow),
    strip: marksOf(sizes.strip, CORNER.strip),
    header: marksOf(sizes.header, CORNER.header),
    bar: marksOf(sizes.bar, CORNER.bar),
  };
}

const SHARED = {
  initialsWeight: "600",
  ring: RING,
  networkBadge: { size: NETWORK_BADGE, logo: NETWORK_BADGE - 2 * RING },
  dot: { size: SPACING[2], pitch: SPACING[4] },
  callout: {
    padding: SPACING[4],
    iconGap: SPACING[3],
    gap: SPACING[2],
    mediaAspect: 16 / 9,
  },
  stepGap: SPACING[2],
} as const;

/** iOS: the unread count of Mail and Messages; the system's spinners in hosts of the same size as Android's (the small one is the system's small size, 16 pt, about the height of the caption it sits beside, T2). */
const IOS_MARKS: MarkRoles = {
  ...SHARED,
  avatar: avatarMarks(IOS_SIZES.avatar),
  count: { height: 20, padding: SPACING[1.5] },
  spinner: { small: 16, large: 36 },
  spinnerLarge: {
    inkToCap: SPACING[2],
    room: SPACING[4],
    inkSlack: 0.5,
    labelLead: 5.7,
    labelTrail: 2,
  },
  calloutActions: { start: 0, bottom: 0 },
};

/** Android: the unread count at 20 dp in labelSmall; M3 Expressive's loading indicator, 20 dp beside words (its shape fills about 80 % of its box) and 48 dp alone. */
const ANDROID_MARKS: MarkRoles = {
  ...SHARED,
  avatar: avatarMarks(ANDROID_SIZES.avatar),
  // A list's unread count is 20 dp, as iOS's and WhatsApp's: M3's 16 dp large badge sits on a navigation icon, and
  // beside a 56 dp chat avatar it reads as a dot (R3-13).
  count: { height: 20, padding: SPACING[1.5] },
  spinner: { small: 20, large: 40 },
  spinnerLarge: {
    inkToCap: SPACING[2],
    room: SPACING[4],
    inkSlack: 4,
    labelLead: 7.4,
    labelTrail: 6,
  },
  calloutActions: { start: SPACING[3], bottom: 14 },
};

/** The identity and feedback roles of the theme's platform. */
export function marks(theme: r<Pick<Theme, "platform">>): MarkRoles {
  return theme.platform === "ios" ? IOS_MARKS : ANDROID_MARKS;
}
