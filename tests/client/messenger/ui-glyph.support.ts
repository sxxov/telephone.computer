import { fileURLToPath } from "node:url";
import type { Theme } from "../../../packages/client/messenger/src/ui/theme/theme";
import { env, everyNode, styleOf } from "./ui.support";

// What an icon role is drawn at, and the symbols drawn to images for Android
// controls, for tests of kit pieces that draw glyphs (C142).

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

const glyphModule = (await import(messenger("src/ui/theme/glyph.ts"))) as {
  glyphMetrics: (
    theme: r<Theme>,
    role: string,
    fontScale: number,
  ) => { box: number; requested: number };
};

/** What an icon role is drawn at on the current theme at a font scale (the window's by default): its box, and the size its symbol is asked for. */
export function glyphOf(
  role: string,
  fontScale: number = env.window.fontScale,
): { box: number; requested: number } {
  return glyphModule.glyphMetrics(env.theme, role, fontScale);
}

/**
 * Draws symbols to images at the size of every icon role of the current theme
 * (at the font scale now), so a control that asks for its own role finds its
 * glyphs drawn without the test naming which role that is.
 */
export async function warmRoles(
  names: readonly string[],
  color: unknown,
): Promise<void> {
  const { warmNativeSymbols } = (await import(
    messenger("src/ui/symbols.ts")
  )) as {
    warmNativeSymbols: (
      names: readonly string[],
      size: number,
      color: unknown,
    ) => Promise<void>;
  };
  for (const role of Object.keys(env.theme.size.icon))
    await warmNativeSymbols(names, glyphOf(role).box, color);
}

/**
 * The heroes in a tree in their platform's shape (AD0-34): on Android the
 * 12-sided cookie's paths (`cookie` is its path), on iOS the circles at the
 * hero tile's size.
 */
export function heroShapes(tree: unknown, cookie: string): number {
  if (env.theme.platform === "android")
    return everyNode(tree).filter(
      (node) => node.type === "Path" && node.props.d === cookie,
    ).length;
  const side = env.theme.size.tile.hero;
  return everyNode(tree).filter((node) => {
    const style = styleOf(node);
    return (
      style.width === side &&
      style.height === side &&
      style.borderRadius === env.theme.radius.control
    );
  }).length;
}
