import { expect, test } from "bun:test";
import { kitModule } from "./ui-kit.support";
import { luminance, parse, type Rgba } from "./ui-colour.support";
import {
  draw,
  env,
  load,
  nodes,
  styleOf,
  useThemeKind,
  type Node,
} from "./ui.support";

// An avatar's plate is a step lighter than the surface it is drawn on, in both looks on both platforms: white on a grey page,
// a sheet or a quiet fill; the system's monogram grey on a white card (nothing is lighter); the fill step in dark.

const { plateFill, resolveSurface } = (await kitModule(
  "primitives/surfaceContext.ts",
)) as unknown as {
  plateFill: (theme: unknown, container: Container) => unknown;
  resolveSurface: (
    theme: unknown,
    container: Container,
    level: string,
    context: string | undefined,
  ) => Container;
};
const Avatar = await load("identity/Avatar.tsx", "Avatar");
const FormRow = await load("lists/FormRow.tsx", "FormRow");
const { SurfaceContext } = (await kitModule(
  "primitives/surfaceContext.ts",
)) as unknown as { SurfaceContext: { _currentValue: unknown } };

type Container = r<{ scope: string; level: string; fill: unknown }>;
type Colour = string | { dynamic: { light: string; dark: string } };
const KINDS = ["ios", "ios-dark", "android", "android-dark"] as const;

/** A colour as drawn in one look: a plain colour, or an iOS dynamic colour's side. */
function drawnIn(colour: unknown, look: "light" | "dark"): Rgba {
  const value = colour as Colour;
  return parse(typeof value === "string" ? value : value.dynamic[look]);
}

/** How far apart two surfaces are in lightness, as a luminance ratio (at least 1). */
function step(a: r<Rgba>, b: r<Rgba>): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

/** Every surface an avatar is drawn on, by where it is and what colour it is. */
function surfaces(theme: r<ReturnType<typeof themeFor>>) {
  const page: Container = { scope: "screen", level: "base", fill: null };
  const modal: Container = { scope: "modal", level: "base", fill: null };
  const plain: Container = {
    scope: "screen",
    level: "base",
    fill: theme.color.surface.plain,
  };
  return {
    page,
    card: resolveSurface(theme, page, "raised", undefined),
    inset: resolveSurface(theme, page, "inset", undefined),
    sheet: modal,
    sheetCard: resolveSurface(theme, modal, "raised", undefined),
    plain,
  };
}

function themeFor(kind: (typeof KINDS)[number]) {
  useThemeKind(kind);
  return env.theme as unknown as {
    platform: string;
    color: {
      surface: Record<string, unknown> & { plain: unknown };
      content: Record<string, unknown>;
    };
  };
}

/** The colour a surface is drawn in. */
function surfaceColour(
  theme: r<ReturnType<typeof themeFor>>,
  container: Container,
): unknown {
  const surface = theme.color.surface as unknown as Record<
    string,
    Record<string, unknown>
  >;
  return container.fill ?? surface[container.scope]?.base;
}

test("the plate is a step lighter than its surface in dark, and in light on every grey surface; on a white surface it is the monogram grey, set apart from it", () => {
  for (const kind of KINDS) {
    const theme = themeFor(kind);
    for (const [name, container] of Object.entries(surfaces(theme))) {
      const plate = plateFill(theme, container);
      for (const look of ["light", "dark"] as const) {
        // Android's colours are plain strings: its look is the theme's own.
        if (
          typeof plate === "string" &&
          look !== (kind.endsWith("dark") ? "dark" : "light")
        )
          continue;
        const on = drawnIn(surfaceColour(theme, container), look);
        const at = drawnIn(plate, look);
        const where = `${kind} ${look} ${name}`;
        expect(step(at, on), where).toBeGreaterThanOrEqual(1.1);
        const white = luminance(on) > 0.95;
        if (look === "dark" || !white)
          expect(luminance(at), where).toBeGreaterThan(luminance(on));
        else expect(luminance(at), where).toBeLessThan(luminance(on));
      }
    }
  }
});

test("on a white card, the iOS chat list's white page and Android's raised list the plate is the system's monogram grey (the ladder's fill)", () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    const theme = themeFor(kind);
    const { card } = surfaces(theme);
    expect(plateFill(theme, card), kind).toBe(
      theme.color.content.plate &&
        (theme.color.content.plate as Record<string, unknown>).card,
    );
    expect(drawnIn(plateFill(theme, card), "light")).toEqual(
      drawnIn(theme.color.content.avatarFill, "light"),
    );
  }
  const ios = themeFor("ios");
  expect(plateFill(ios, surfaces(ios).plain)).toBe(
    (ios.color.content.plate as Record<string, unknown>).card,
  );
});

test("an avatar draws the plate of the surface it is published on (a group's card, a page, a quiet fill), and the page's by default", () => {
  for (const kind of KINDS) {
    const theme = themeFor(kind);
    const { page, card, inset } = surfaces(theme);
    const filled = (tree: unknown, fill: unknown) =>
      nodes(tree, "View").filter(
        (node: r<Node>) => styleOf(node).backgroundColor === fill,
      );
    // In dark the page and a card share the fill step; in light a card is the monogram grey and the page white.
    if (!kind.endsWith("dark"))
      expect(plateFill(theme, card), kind).not.toBe(plateFill(theme, page));
    expect(
      filled(
        draw(Avatar, { name: "Aisha", size: "list" }),
        plateFill(theme, page),
      ),
    ).toHaveLength(1);
    for (const container of [card, inset]) {
      const previous = SurfaceContext._currentValue;
      SurfaceContext._currentValue = container;
      try {
        const tree = draw(Avatar, { name: "Aisha", size: "list" });
        expect(filled(tree, plateFill(theme, container)), kind).toHaveLength(1);
      } finally {
        SurfaceContext._currentValue = previous;
      }
    }
  }
});

test("an avatar leading a native form row sits on the group's card, so its plate is the monogram grey on the white card in light, not the white of the page", () => {
  for (const kind of ["ios", "android"] as const) {
    const theme = themeFor(kind);
    const tree = draw(FormRow, {
      title: "Aisha Rahman",
      leading: { kind: "avatar", name: "Aisha Rahman" },
    });
    const plates = (fill: unknown) =>
      nodes(tree, "View").filter(
        (node: r<Node>) => styleOf(node).backgroundColor === fill,
      );
    const content = theme.color.content as unknown as Record<
      string,
      Record<string, unknown>
    >;
    expect(plates(content.plate?.card), kind).toHaveLength(1);
    expect(plates(content.plate?.page), kind).toHaveLength(0);
  }
});
