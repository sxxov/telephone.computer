import { BRAND_COLORS } from "../../theme/tokens";

/**
 * The linked apps' own logos (C137: linked apps show their real brand logos,
 * an exception to the symbol rule), as vector art in a 24 x 24 box. The marks
 * are the official shapes: WhatsApp's bubble and handset and Messenger's
 * bubble and bolt follow Simple Icons (CC0, simpleicons.org); Instagram's
 * glyph is built from its published geometry (a rounded square, a ring and a
 * dot). The colours are the brands' own (`BRAND_COLORS` in the token file).
 */

const [M0, M1, M2, M3] = BRAND_COLORS.messenger;
const [I0, I1, I2, I3] = BRAND_COLORS.instagram;

/** WhatsApp's bubble outline, the green under the white glyph. */
const WHATSAPP_BUBBLE =
  "M20.464 3.488A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z";

/** WhatsApp's glyph: the handset inside the bubble's ring. */
const WHATSAPP_GLYPH =
  "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z";

/** Messenger's bubble, filled with its gradient. */
const MESSENGER_BUBBLE =
  "M.001 11.639C.001 4.949 5.241 0 12.001 0S24 4.95 24 11.639c0 6.689-5.24 11.638-12 11.638-1.21 0-2.38-.16-3.47-.46a.96.96 0 0 0-.64.05l-2.39 1.05a.96.96 0 0 1-1.35-.85l-.07-2.14a.97.97 0 0 0-.32-.68A11.39 11.389 0 0 1 .002 11.64Z";

/** Messenger's bolt, white on the bubble. */
const MESSENGER_BOLT =
  "M8.321 9.449l-3.52 5.6c-.35.53.32 1.139.82.75l3.79-2.87c.26-.2.6-.2.87 0l2.8 2.1c.84.63 2.04.4 2.6-.48l3.52-5.6c.35-.53-.32-1.13-.82-.75l-3.79 2.87c-.25.2-.6.2-.86 0l-2.8-2.1a1.8 1.8 0 0 0-2.61.48Z";

/** Instagram's glyph: the rounded square, the lens ring and the dot (even-odd). */
const INSTAGRAM_GLYPH =
  "M7 0H17A7 7 0 0 1 24 7V17A7 7 0 0 1 17 24H7A7 7 0 0 1 0 17V7A7 7 0 0 1 7 0ZM7 2.16H17A4.84 4.84 0 0 1 21.84 7V17A4.84 4.84 0 0 1 17 21.84H7A4.84 4.84 0 0 1 2.16 17V7A4.84 4.84 0 0 1 7 2.16ZM5.84 12A6.16 6.16 0 1 0 18.16 12A6.16 6.16 0 1 0 5.84 12ZM8 12A4 4 0 1 0 16 12A4 4 0 1 0 8 12ZM16.97 5.59A1.44 1.44 0 1 0 19.85 5.59A1.44 1.44 0 1 0 16.97 5.59Z";

/** A gradient stop: where it sits (0 to 1) and its colour. */
type BrandStop = { readonly offset: number; readonly color: string };

/** A radial gradient over the logo's box, in shares of it. */
type BrandGradient = {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly stops: readonly BrandStop[];
};

/** One drawn layer: a path, filled with a colour or the logo's gradient, and stroked to widen it. */
export type BrandLayer = {
  readonly d: string;
  readonly fill: string | "gradient";
  readonly evenOdd?: boolean;
  /** A stroke in the fill's colour, widening the shape by half its width each side. */
  readonly widen?: number;
  /** The layer's own box inside the logo's, as an inset in 24ths: the glyph on Instagram's tile. */
  readonly inset?: number;
};

export type BrandArt = {
  /** Room around the 24 box for a widened layer, in 24ths. */
  readonly pad?: number;
  /** A rounded square under the layers, in the gradient: Instagram's tile. */
  readonly tile?: { readonly radius: number };
  readonly gradient?: BrandGradient;
  readonly layers: readonly BrandLayer[];
};

const WHITE = BRAND_COLORS.white;

/**
 * WhatsApp: the white glyph on its green bubble, the green widened past the
 * ring as the logo draws it. Messenger: the bolt on the gradient bubble.
 * Instagram: the white glyph on its gradient tile.
 */
export const BRAND_ART = {
  whatsapp: {
    pad: 1.2,
    layers: [
      { d: WHATSAPP_BUBBLE, fill: BRAND_COLORS.whatsapp, widen: 2.4 },
      { d: WHATSAPP_GLYPH, fill: WHITE },
    ],
  },
  facebook_messenger: {
    gradient: {
      cx: 0.19,
      cy: 0.99,
      r: 1.08,
      stops: [
        { offset: 0, color: M0 },
        { offset: 0.61, color: M1 },
        { offset: 0.93, color: M2 },
        { offset: 1, color: M3 },
      ],
    },
    layers: [
      { d: MESSENGER_BUBBLE, fill: "gradient" },
      { d: MESSENGER_BOLT, fill: WHITE },
    ],
  },
  instagram: {
    tile: { radius: 6.5 },
    gradient: {
      cx: 0.3,
      cy: 1.07,
      r: 1.5,
      stops: [
        { offset: 0, color: I0 },
        { offset: 0.05, color: I0 },
        { offset: 0.45, color: I1 },
        { offset: 0.6, color: I2 },
        { offset: 0.9, color: I3 },
      ],
    },
    layers: [{ d: INSTAGRAM_GLYPH, fill: WHITE, evenOdd: true, inset: 4.8 }],
  },
} as const satisfies Record<string, BrandArt>;
