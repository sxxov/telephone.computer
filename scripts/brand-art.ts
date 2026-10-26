import { Resvg } from "@resvg/resvg-js";
import { AppError } from "@server/common/platform/errors";
import { format, resolveConfig } from "prettier";

/** One filled shape of the owner's artwork, exactly as drawn in the SVG. */
export type ArtPath = {
  d: string;
  /** A colour, or `url(#id)` naming one of the gradients. */
  fill: string;
  /** The wordmark has no outline; the mark has a hairline one. */
  outline?: { stroke: string; width: string };
};

export type ArtGradient = {
  id: string;
  x1: string;
  y1: string;
  x2: string;
  y2: string;
  stops: { offset: string; color: string }[];
};

/** The owner's brand SVG, read into data the app draws with react-native-svg. */
export type Art = {
  width: number;
  height: number;
  paths: ArtPath[];
  gradients: ArtGradient[];
};

const TAG = /<(\/?)([A-Za-z]+)([^>]*?)(\/?)>/gu;
const ATTRIBUTE = /([A-Za-z][\w:-]*)="([^"]*)"/gu;

function attributes(source: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of source.matchAll(ATTRIBUTE)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) found.set(name, value);
  }
  return found;
}

function required(found: ReadonlyMap<string, string>, name: string): string {
  const value = found.get(name);
  if (value === undefined)
    throw new AppError("brand_svg_unsupported", {
      cause: new Error(`Missing attribute ${name}`),
    });
  return value;
}

function unsupported(what: string): never {
  throw new AppError("brand_svg_unsupported", { cause: new Error(what) });
}

function readPath(found: ReadonlyMap<string, string>): ArtPath {
  for (const name of found.keys())
    if (!["d", "fill", "stroke", "stroke-width"].includes(name))
      unsupported(`path attribute ${name}`);
  const d = required(found, "d");
  const fill = required(found, "fill");
  const stroke = found.get("stroke");
  const width = found.get("stroke-width");
  if ((stroke === undefined) !== (width === undefined))
    unsupported("a stroke without its width");
  return stroke === undefined || width === undefined
    ? { d, fill }
    : { d, fill, outline: { stroke, width } };
}

function readGradient(found: ReadonlyMap<string, string>): ArtGradient {
  if (found.get("gradientUnits") !== "userSpaceOnUse")
    unsupported("gradient units other than userSpaceOnUse");
  return {
    id: required(found, "id"),
    x1: required(found, "x1"),
    y1: required(found, "y1"),
    x2: required(found, "x2"),
    y2: required(found, "y2"),
    stops: [],
  };
}

/**
 * Reads the shapes the brand SVGs use (paths filled with a colour or a linear
 * gradient) and fails on anything else, so a redesigned file is never drawn
 * partly.
 */
export function parseArt(svg: string): Art {
  const paths: ArtPath[] = [];
  const gradients: ArtGradient[] = [];
  let size: { width: number; height: number } | undefined;
  for (const match of svg.matchAll(TAG)) {
    const [, closing, name, rest] = match;
    if (closing === "/" || name === undefined || rest === undefined) continue;
    const found = attributes(rest);
    if (name === "svg") {
      const width = Number(required(found, "width"));
      const height = Number(required(found, "height"));
      if (
        required(found, "viewBox") !== `0 0 ${String(width)} ${String(height)}`
      )
        unsupported("a viewBox that is not the width and height");
      size = { width, height };
    } else if (name === "path") paths.push(readPath(found));
    else if (name === "linearGradient") gradients.push(readGradient(found));
    else if (name === "stop")
      gradients.at(-1)?.stops.push({
        offset: required(found, "offset"),
        color: required(found, "stop-color"),
      });
    else if (name !== "defs") unsupported(`element ${name}`);
  }
  if (size === undefined || paths.length === 0) unsupported("no drawing");
  return { ...size, paths, gradients };
}

/** What an icon is drawn with: a canvas, and how the artwork's colours change. */
export type IconStyle = {
  /** A solid canvas; without it the PNG is transparent. */
  background?: string;
  /** Replaces every colour, gradient included, with one colour. */
  solid?: string;
  /** Replaces the artwork's black, keeping its gradients. */
  black?: string;
  /** Replaces any colour of the artwork, a gradient stop included, by its value. */
  recolour?: Readonly<Record<string, string>>;
  /** How much of the canvas height the mark covers. */
  markHeight: number;
};

const CANVAS = 1024;

// The artwork has no text, so resvg need not scan the system's fonts (slow, and
// a different list on each machine).
const RESVG = { font: { loadSystemFonts: false } };

function paint(value: string, style: r<IconStyle>): string {
  if (style.solid !== undefined) return style.solid;
  const recoloured = style.recolour?.[value];
  if (recoloured !== undefined) return recoloured;
  return value === "black" ? (style.black ?? value) : value;
}

function gradientSvg(gradient: r<ArtGradient>, style: r<IconStyle>): string {
  const stops = gradient.stops
    .map(
      (stop: r<ArtGradient["stops"][number]>) =>
        `<stop offset="${stop.offset}" stop-color="${paint(stop.color, style)}"/>`,
    )
    .join("");
  return `<linearGradient id="${gradient.id}" x1="${gradient.x1}" y1="${gradient.y1}" x2="${gradient.x2}" y2="${gradient.y2}" gradientUnits="userSpaceOnUse">${stops}</linearGradient>`;
}

function pathSvg(path: r<ArtPath>, style: r<IconStyle>): string {
  const outline =
    path.outline === undefined
      ? ""
      : ` stroke="${paint(path.outline.stroke, style)}" stroke-width="${path.outline.width}"`;
  return `<path d="${path.d}" fill="${paint(path.fill, style)}"${outline}/>`;
}

function artSvg(art: r<Art>): string {
  const body = art.paths
    .map((path: r<ArtPath>) => pathSvg(path, { markHeight: 1 }))
    .join("");
  const defs = art.gradients
    .map((gradient: r<ArtGradient>) => gradientSvg(gradient, { markHeight: 1 }))
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(art.width)}" height="${String(art.height)}" viewBox="0 0 ${String(art.width)} ${String(art.height)}"><defs>${defs}</defs>${body}</svg>`;
}

/**
 * The 1024 x 1024 icon canvas as SVG, with the mark centred on its drawn
 * bounds (not its viewBox) and `markHeight` of the canvas tall.
 */
export function iconSvg(art: r<Art>, style: r<IconStyle>): string {
  const bounds = new Resvg(artSvg(art), RESVG).getBBox();
  if (bounds === undefined) unsupported("an empty drawing");
  const scale = (style.markHeight * CANVAS) / bounds.height;
  const x = CANVAS / 2 - (bounds.x + bounds.width / 2) * scale;
  const y = CANVAS / 2 - (bounds.y + bounds.height / 2) * scale;
  const background =
    style.background === undefined
      ? ""
      : `<rect width="${String(CANVAS)}" height="${String(CANVAS)}" fill="${style.background}"/>`;
  const defs = art.gradients
    .map((gradient: r<ArtGradient>) => gradientSvg(gradient, style))
    .join("");
  const paths = art.paths
    .map((path: r<ArtPath>) => pathSvg(path, style))
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(CANVAS)}" height="${String(CANVAS)}" viewBox="0 0 ${String(CANVAS)} ${String(CANVAS)}">${background}<defs>${defs}</defs><g transform="translate(${x.toFixed(3)} ${y.toFixed(3)}) scale(${scale.toFixed(5)})">${paths}</g></svg>`;
}

/** Rasterises SVG at its own size. */
export function rasterise(svg: string) {
  return new Resvg(svg, RESVG).render();
}

/** The owner's brand files and the files made from them, relative to the repository root. */
const BRAND = "packages/client/messenger/assets/brand";
export const brandSources = {
  mark: `${BRAND}/mark.svg`,
  lockup: `${BRAND}/lockup.svg`,
} as const;
export const artModule =
  "packages/client/messenger/src/ui/screens/brand/logoArt.ts";

// The iOS icon fills the canvas to the edge (the system rounds it); the mark
// covers 58% of its height. Android's adaptive icon shows a circle of 66/108
// of the foreground, so the mark is smaller there: its corners stay inside
// the circle on every launcher mask. The splash image is square, so
// expo-splash-screen's one `imageWidth` sizes the mark alike on both platforms.
const IOS_MARK = 0.58;
const ANDROID_MARK = 0.48;
const SPLASH_MARK = 0.6;

/**
 * The mark's colours on a dark page, by the colour they replace: the light grey
 * of the dark app icon for the black, and the fade at the foot of the capsules
 * running from light to mid grey, so the mark keeps its contrast (3:1 on the
 * dark pages). The dark splash image is drawn with these, and the generated art
 * module hands the same map to the Logo, so the hand-off from the splash to the
 * first screen does not shift.
 */
export const DARK_PAINT = {
  black: "#E5E5EA",
  "#444444": "#BBBBBB",
  "#AAAAAA": "#777777",
} as const;

/**
 * The PNGs. iOS 26 takes light, dark and tinted icons: the dark one swaps the
 * mark's black for light grey, the tinted one is a white mark on black for the
 * system to tint. Android's themed icon wants one colour on transparency. The
 * dark splash is the splash with the same light grey, on transparency.
 */
export const iconStyles = {
  "icon.png": { background: "#F2F2F7", markHeight: IOS_MARK },
  "icon-dark.png": {
    background: "#1C1C1E",
    black: DARK_PAINT.black,
    markHeight: IOS_MARK,
  },
  "icon-tinted.png": {
    background: "#000000",
    solid: "#FFFFFF",
    markHeight: IOS_MARK,
  },
  "adaptive-foreground.png": { markHeight: ANDROID_MARK },
  "adaptive-monochrome.png": { solid: "#000000", markHeight: ANDROID_MARK },
  "splash.png": { markHeight: SPLASH_MARK },
  // The splash on the dark page: the mark's black would vanish on it.
  "splash-dark.png": { recolour: DARK_PAINT, markHeight: SPLASH_MARK },
} as const satisfies Record<string, IconStyle>;

export type BrandFile = { path: string; content: string | Uint8Array };

/** The generated module: the artwork as data, in the order and colours of the SVGs. */
async function artSource(art: r<{ mark: Art; lockup: Art }>): Promise<string> {
  const path = artModule;
  const source = `// Generated by scripts/brand-icons.ts from assets/brand/*.svg. Do not edit.
export const MARK_ART = ${JSON.stringify(art.mark)} as const;
export const LOCKUP_ART = ${JSON.stringify(art.lockup)} as const;
export const DARK_PAINT: Readonly<Record<string, string>> = ${JSON.stringify(DARK_PAINT)};
`;
  return format(source, { ...(await resolveConfig(path)), filepath: path });
}

/** Every generated file, in memory, formatted as committed. */
export async function brandFiles(
  svgs: r<{ mark: string; lockup: string }>,
): Promise<BrandFile[]> {
  const mark = parseArt(svgs.mark);
  const lockup = parseArt(svgs.lockup);
  const icons = Object.entries(iconStyles).map(
    ([name, style]: readonly [string, r<IconStyle>]) => ({
      path: `${BRAND}/${name}`,
      content: rasterise(iconSvg(mark, style)).asPng(),
    }),
  );
  return [
    ...icons,
    { path: artModule, content: await artSource({ mark, lockup }) },
  ];
}
