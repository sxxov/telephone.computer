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

const { surface, state, content } = COLOR_ROLES;
const CONTEXTS = { screen: surface.screen, modal: surface.modal } as const;

/**
 * The smallest step between two surfaces: about as far apart as iOS's own
 * grouped background and its cells (#F2F2F7 under white, 1.12:1).
 */
const MIN_STEP = 1.1;

/** The least a light disabled fill is set from the page and from white: a disabled capsule must show. */
const MIN_DISABLED_STEP = 1.05;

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

test("a quiet control on an inset surface takes a fill set apart from every inset fill, so its capsule shows on a callout or a chip group (AD2-1)", () => {
  for (const { platform, scheme, context, levels } of EVERY) {
    expect(
      step(
        drawn(platform, scheme, surface.onInset),
        drawn(platform, scheme, levels.inset),
      ),
      `${platform} ${scheme} ${context} control on inset`,
    ).toBeGreaterThanOrEqual(MIN_STEP);
  }
  // In light it is the top of the ladder, white; in dark a step up from the highest inset fill.
  for (const platform of PLATFORMS) {
    expect(luminance(drawn(platform, "light", surface.onInset))).toBe(1);
    expect(luminance(drawn(platform, "dark", surface.onInset))).toBeGreaterThan(
      luminance(drawn(platform, "dark", surface.modal.inset)),
    );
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

/** A grey's level (0 to 255): the ladder's greys are pure greyscale. */
const level = (platform: Platform, scheme: Scheme, spec: r<TokenSpec>) =>
  drawn(platform, scheme, spec)[0];

test("few steps the eye separates (AD0-13): a field sits on its group by about the light ladder's 1.3:1 in dark too, and the highlight is 10 levels past the fill", () => {
  for (const { platform, scheme, context, levels } of EVERY) {
    const where = `${platform} ${scheme} ${context}`;
    expect(
      step(
        drawn(platform, scheme, levels.inset),
        drawn(platform, scheme, levels.raised),
      ),
      `inset on raised, ${where}`,
    ).toBeGreaterThanOrEqual(1.25);
  }
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES) {
      const where = `${platform} ${scheme}`;
      const selected = level(platform, scheme, state.selected);
      expect(
        Math.abs(selected - level(platform, scheme, surface.screen.inset)),
        `selected and the fill, ${where}`,
      ).toBeGreaterThanOrEqual(10);
      // The photo placeholder and the monogram are the fill, not near-duplicates of it.
      expect(content.photoPlaceholder[platform][scheme]).toBe(
        surface.screen.inset[platform][scheme],
      );
      expect(content.avatarFill[platform][scheme]).toBe(
        surface.screen.inset[platform][scheme],
      );
    }
  // iOS draws a pressed row as the highlight, so an avatar on a pressed row stays visible.
  for (const scheme of SCHEMES)
    expect(
      Math.abs(
        level("ios", scheme, state.pressed) -
          level("ios", scheme, content.avatarFill),
      ),
    ).toBeGreaterThanOrEqual(10);
});

test("a disabled fill is opaque and quieter than every enabled fill: in light lighter than the page and clearly lighter than the tonal fill (never between them), in dark nearer its surface than the fill is (AD0-10, AD0-112)", () => {
  for (const { platform, scheme, context, levels } of EVERY) {
    const disabled = drawn(platform, scheme, state.disabledFill);
    expect(disabled[3]).toBe(1);
    for (const under of ["base", "raised"] as const) {
      const where = `${platform} ${scheme} ${context} ${under}`;
      const surfaceUnder = drawn(platform, scheme, levels[under]);
      expect(step(disabled, surfaceUnder), where).toBeLessThan(
        step(drawn(platform, scheme, levels.inset), surfaceUnder),
      );
    }
    if (scheme === "light") {
      const page = drawn(platform, scheme, levels.base);
      expect(luminance(disabled)).toBeGreaterThan(luminance(page));
      expect(
        step(disabled, drawn(platform, scheme, levels.inset)),
      ).toBeGreaterThanOrEqual(MIN_STEP);
      // Its capsule reads on the page and on a white group alike (AD1-8): it is as far from white as from the
      // page, the most one fill can be, for the page is only 1.1:1 from white.
      expect(
        step(disabled, page),
        `${platform} on the page`,
      ).toBeGreaterThanOrEqual(MIN_DISABLED_STEP);
      expect(
        step(disabled, drawn(platform, scheme, levels.raised)),
        `${platform} on white`,
      ).toBeGreaterThanOrEqual(MIN_DISABLED_STEP);
    }
  }
});

test("the message field and the reply strip, the conversation's quiet fill, are at least 8 levels from the canvas they sit on in both looks on both platforms, so a draft never reads as loose words (T12)", () => {
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES)
      expect(
        Math.abs(
          level(platform, scheme, surface.conversation.quiet) -
            level(platform, scheme, surface.conversation.canvas),
        ),
        `${platform} ${scheme}`,
      ).toBeGreaterThanOrEqual(8);
});
