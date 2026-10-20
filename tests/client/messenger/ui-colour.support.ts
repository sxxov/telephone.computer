import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import type {
  Scheme,
  TokenSpec,
} from "../../../packages/client/messenger/src/ui/theme/spec";
import {
  TOKENS,
  type TokenName,
} from "../../../packages/client/messenger/src/ui/theme/tokens";

// WCAG contrast of a colour on a background, from the values the roles are
// drawn from. A translucent colour is laid over what is under it, as the screen
// draws it. An iOS system colour carries the value the system draws for it, so
// iOS and Android are held to the same pairs.

export type Rgba = [number, number, number, number];
export type Platform = "ios" | "android";

export const PLATFORMS: readonly Platform[] = ["ios", "android"];
export const SCHEMES: readonly Scheme[] = ["light", "dark"];
/** 4.5:1 for text (ui.md section 1.9). */
export const TEXT_MIN = 4.5;
/** 3:1 for a glyph or any other part of a control. */
export const GRAPHIC_MIN = 3;

/**
 * The brand teal the app dropped (C135), every value it was drawn in and the
 * washes and fills made from it. No role, asset or pairing colour is one of
 * these any more. Compared in upper case.
 */
export const OLD_TEAL: readonly string[] = [
  "#0B6F78",
  "#006971",
  "#4FD1DC",
  "#4FD8E3",
  "#00535B",
  "#8BE8F0",
  "#DDF0F1",
  "#12353A",
  "#CDE7EA",
  "#324B4E",
  "#9EF0F8",
  "#004F56",
  "#002023",
  "#00363B",
  "#F5FAFB",
  "#0E1415",
  "RGBA(11,111,120,",
  "RGBA(0,105,113,",
  "RGBA(79,209,220,",
  "RGBA(79,216,227,",
];

export function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color);
  if (hex?.[1] !== undefined) {
    const value = Number.parseInt(hex[1], 16);
    return [value >> 16, (value >> 8) & 0xff, value & 0xff, 1];
  }
  const parts = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/u.exec(color);
  if (parts === null) throw new Error(`Cannot read ${color}`);
  return [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
    Number(parts[4]),
  ];
}

export function over(top: r<Rgba>, under: r<Rgba>): Rgba {
  const [red, green, blue, alpha] = top;
  return [
    red * alpha + under[0] * (1 - alpha),
    green * alpha + under[1] * (1 - alpha),
    blue * alpha + under[2] * (1 - alpha),
    1,
  ];
}

export function luminance([red, green, blue]: r<Rgba>): number {
  const linear = (channel: number) => {
    const unit = channel / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

/** The value a role is drawn from on a platform and appearance. */
export function drawnSpec(
  platform: Platform,
  scheme: Scheme,
  spec: r<TokenSpec>,
): Rgba {
  return parse(spec[platform][scheme]);
}

/** A role laid over an opaque surface role, as the screen draws a translucent fill. */
export function laid(
  platform: Platform,
  scheme: Scheme,
  spec: r<TokenSpec>,
  under: r<TokenSpec>,
): Rgba {
  return over(
    drawnSpec(platform, scheme, spec),
    drawnSpec(platform, scheme, under),
  );
}

/** The value a deprecated token is drawn from on a platform and appearance. */
export function drawn(
  platform: Platform,
  scheme: Scheme,
  name: TokenName,
): Rgba {
  return drawnSpec(platform, scheme, TOKENS[name]);
}

/** A background as an opaque colour: a translucent fill is laid over the screen's page. */
export function surface(
  platform: Platform,
  scheme: Scheme,
  name: TokenName,
): Rgba {
  return laid(platform, scheme, TOKENS[name], COLOR_ROLES.surface.screen.base);
}

export function contrast(foreground: r<Rgba>, background: r<Rgba>): number {
  const laidOn = over(foreground, background);
  const [light, dark] = [luminance(laidOn), luminance(background)].sort(
    (a: number, b: number) => b - a,
  );
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/** The widest gap between two colour channels: 0 for a pure grey, over 100 for the teal. */
export function spread(color: r<Rgba>): number {
  const channels = color.slice(0, 3);
  return Math.max(...channels) - Math.min(...channels);
}

/** Every spec of a role tree, with its dotted path. */
export function roleLeaves(
  tree: object = COLOR_ROLES,
  path = "",
): [string, TokenSpec][] {
  return Object.entries(tree).flatMap(
    ([name, node]: readonly [string, object]) =>
      "ios" in node && "android" in node
        ? [[`${path}${name}`, node as TokenSpec] as [string, TokenSpec]]
        : roleLeaves(node, `${path}${name}.`),
  );
}

/** The value at a dotted path of a resolved role tree (`theme.color`). */
export function at(tree: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce(
      (node: unknown, key: string) => (node as Record<string, unknown>)[key],
      tree,
    );
}
