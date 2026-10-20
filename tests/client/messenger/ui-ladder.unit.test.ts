import { expect, test } from "bun:test";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import type {
  Scheme,
  TokenSpec,
} from "../../../packages/client/messenger/src/ui/theme/spec";
import {
  drawnSpec,
  laid,
  luminance,
  PLATFORMS,
  SCHEMES,
  type Platform,
  type Rgba,
} from "./ui-colour.support";
import { load, themeOf } from "./ui.support";

// The surface ladder (ui-library.md §5.5, ui.md §0 R-1): a raised surface is
// lighter than what it sits on, in light and in dark, on both platforms,
// inside sheets too. A page holds raised groups and inset fills; a sheet is
// the page tone in light and a step up in dark, with its own raised and inset
// steps. Each step is one the eye separates.

const { surface, state } = COLOR_ROLES;
const CONTEXTS = { screen: surface.screen, modal: surface.modal } as const;
const listSurfaceOf = (await load(
  "theme/surface.tsx",
  "listSurfaceOf",
)) as unknown as (
  theme: unknown,
  look: "page" | "grouped",
) => { page: unknown; segment: unknown };

/**
 * The smallest step between two surfaces: about as far apart as iOS's own
 * grouped background and its cells (#F2F2F7 under white, 1.12:1).
 */
const MIN_STEP = 1.1;

/** How far apart two opaque colours are in lightness, as a luminance ratio (at least 1). */
function step(a: r<Rgba>, b: r<Rgba>): number {
  const [high, low] = [luminance(a), luminance(b)].sort(
    (x: number, y: number) => y - x,
  );
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

const drawn = (platform: Platform, scheme: Scheme, spec: r<TokenSpec>) =>
  drawnSpec(platform, scheme, spec);

/** Every platform, appearance and context. */
const EVERY = PLATFORMS.flatMap((platform: Platform) =>
  SCHEMES.flatMap((scheme: Scheme) =>
    (Object.keys(CONTEXTS) as (keyof typeof CONTEXTS)[]).map((context) => ({
      platform,
      scheme,
      context,
      levels: CONTEXTS[context],
    })),
  ),
);

test("raised is lighter than its base in both contexts, light and dark, on both platforms, by a step the eye sees", () => {
  expect(EVERY).toHaveLength(8);
  for (const { platform, scheme, context, levels } of EVERY) {
    const base = drawn(platform, scheme, levels.base);
    const raised = drawn(platform, scheme, levels.raised);
    const where = `${platform} ${scheme} ${context}`;
    expect(luminance(raised), where).toBeGreaterThan(luminance(base));
    expect(step(raised, base), where).toBeGreaterThanOrEqual(MIN_STEP);
  }
});

test("an inset fill is set apart from both the base and the raised surface of its context", () => {
  for (const { platform, scheme, context, levels } of EVERY) {
    const inset = drawn(platform, scheme, levels.inset);
    for (const level of ["base", "raised"] as const)
      expect(
        step(inset, drawn(platform, scheme, levels[level])),
        `${platform} ${scheme} ${context} inset on ${level}`,
      ).toBeGreaterThanOrEqual(MIN_STEP);
  }
});

test("a sheet takes the page tone in light, so its groups are white on it, and lifts a step above the page in dark", () => {
  for (const platform of PLATFORMS) {
    expect(drawn(platform, "light", surface.modal.base)).toEqual(
      drawn(platform, "light", surface.screen.base),
    );
    expect(drawn(platform, "light", surface.modal.raised)).toEqual([
      255, 255, 255, 1,
    ]);
    const sheet = drawn(platform, "dark", surface.modal.base);
    const page = drawn(platform, "dark", surface.screen.base);
    expect(luminance(sheet)).toBeGreaterThan(luminance(page));
    expect(step(sheet, page)).toBeGreaterThanOrEqual(MIN_STEP);
  }
});

test("plain is the iOS chat list's white and black page; Android has none, so its plain is the page", () => {
  expect(surface.plain.ios).toMatchObject({
    light: "#FFFFFF",
    dark: "#000000",
  });
  expect(surface.plain.android).toEqual(surface.screen.base.android);
});

test("a chosen item and a pressed row read on every surface they are drawn on", () => {
  for (const { platform, scheme, context, levels } of EVERY)
    for (const level of ["base", "raised"] as const) {
      const under = drawn(platform, scheme, levels[level]);
      const where = `${platform} ${scheme} ${context} ${level}`;
      expect(
        step(drawn(platform, scheme, state.selected), under),
        `selected on ${where}`,
      ).toBeGreaterThanOrEqual(MIN_STEP);
      // A pressed row is pressed over its own raised fill.
      if (level === "raised")
        expect(
          step(laid(platform, scheme, state.pressed, levels.raised), under),
          `pressed on ${where}`,
        ).toBeGreaterThanOrEqual(MIN_STEP);
    }
});

test("theme v1's two list looks are one ladder now: both give the page and its raised segments", () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    const theme = themeOf(kind);
    const expected = {
      page: theme.color.surface.screen.base,
      segment: theme.color.surface.screen.raised,
    };
    expect(listSurfaceOf(theme, "page")).toMatchObject(expected);
    expect(listSurfaceOf(theme, "grouped")).toMatchObject(expected);
  }
});
