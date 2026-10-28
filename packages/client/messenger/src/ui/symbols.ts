import * as Sentry from "@sentry/react-native";
import { loadAsync } from "expo-font";
import {
  unstable_getMaterialSymbolSourceAsync,
  type SFSymbol,
} from "expo-symbols";
import regular from "expo-symbols/androidWeights/regular";
import { useEffect, useState } from "react";
import {
  Platform,
  useWindowDimensions,
  type ColorValue,
  type ImageSourcePropType,
} from "react-native";
import { font, type ModifierConfig } from "@expo/ui/swift-ui/modifiers";
import { ICONS, type IconName } from "./icons";
import {
  STANDALONE_WEIGHT,
  symbolWeight,
  type IconRole,
} from "./primitives/iconSize";
import { toneColor, useControlState, type IconTone } from "./primitives/tone";
import { glyphSizeOf, type GlyphSize } from "./theme/glyph";
import { nativeFont, type TypeStyleName } from "./theme/typeStyles";
import { useTheme } from "./theme/useTheme";

/**
 * Loads the font Android draws Material Symbols with, once. expo-symbols'
 * `SymbolView` loads it again in an effect of its own and draws nothing until
 * that settles, so an icon in a list row pops in after the row mounts; with the
 * font loaded before the first screen, the load that `SymbolView` asks for
 * finds it done. It is the weight `SymbolView` uses by default. iOS draws SF
 * Symbols natively and needs no font.
 */
export function loadSymbolFont(): Promise<void> {
  if (Platform.OS !== "android") return Promise.resolve();
  return loadAsync({ [regular.name]: regular.font });
}

/**
 * iOS: the font of an SF Symbol drawn in a SwiftUI host beside the words of a type style
 * (`Image` next to `Text`): the style's size, one weight step heavier than its label at every
 * weight (AD0-9, AD2-4, AD3-1), as the React Native `Icon` draws it. A row's leading symbol and
 * a selection mark take the row title's.
 */
export function symbolFont(style: TypeStyleName): ModifierConfig {
  const label = nativeFont(style, "ios");
  return font({ ...label, weight: symbolWeight(label.weight) });
}

/**
 * iOS: the font of an SF Symbol on its own in a SwiftUI host (an icon button's glyph, a
 * field's action, a tile's glyph) at a size from `useGlyphBox`: the one standalone weight
 * (ui.md 6.10, AD3-1), as the React Native `Icon` of a standalone role draws it.
 */
export function standaloneFont(size: number): ModifierConfig {
  return font({ size, weight: STANDALONE_WEIGHT });
}

/**
 * iOS: the font of an SF Symbol at the end of a field (the action's glyph, C147-3 New C, T15) at a size from
 * `useGlyphBox("trailing")`: a subordinate mark, its ink about 0.6em and at the stem of the words beside it, so it never
 * outweighs them (the standalone weight and size made the "+" 1.07em of ink, 1.4 times the cap height).
 */
export function trailingFont(size: number): ModifierConfig {
  return font({
    size,
    weight: symbolWeight(nativeFont("body", "ios").weight),
  });
}

/** The symbols bars and toolbars draw, drawn at start; add one when a bar item uses it. */
export const BAR_SYMBOLS: readonly IconName[] = [
  "back",
  "close",
  "search",
  "compose",
  "newGroup",
  "more",
  "sort",
  "add",
  "info",
  "person",
  "reply",
  "copy",
  "forwardMessage",
  "memory",
  "memories",
  "share",
];

/** A symbol as a native component takes it, on each platform. */
type NativeSymbol = { ios: SFSymbol; android: ImageSourcePropType | null };

// Material Symbols drawn to images, by symbol, size and colour. Drawing one
// loads the font and renders a bitmap, so each is made once.
const drawn = new Map<string, ImageSourcePropType>();
const drawing = new Map<string, Promise<void>>();

const keyOf = (name: IconName, size: GlyphSize, color: string) =>
  `${ICONS[name].android}|${String(size)}|${color}`;

async function renderNativeSymbol(
  key: string,
  name: IconName,
  size: GlyphSize,
  color: string,
): Promise<void> {
  const source = await unstable_getMaterialSymbolSourceAsync(
    ICONS[name].android,
    size,
    color,
  );
  if (source !== null) drawn.set(key, source);
}

/**
 * Draws a Material Symbol to an image and remembers it. A failure is reported
 * to Sentry, and is not remembered, so a later request tries again; the
 * promise never rejects, so no caller leaves an unhandled rejection behind.
 */
function drawNativeSymbol(
  name: IconName,
  size: GlyphSize,
  color: string,
): Promise<void> {
  const key = keyOf(name, size, color);
  if (drawn.has(key)) return Promise.resolve();
  const known = drawing.get(key);
  if (known !== undefined) return known;
  const started = renderNativeSymbol(key, name, size, color)
    .catch((error: unknown) => {
      Sentry.captureException(error);
    })
    .finally(() => drawing.delete(key));
  drawing.set(key, started);
  return started;
}

/**
 * Draws the symbols a native host will show before it does, at one size and
 * in one colour, so the first host that asks for them finds them drawn: the
 * root draws the bar's at the `iconButton` role's size (`useGlyphSize`).
 * Android only: on iOS the system draws the SF Symbol.
 *
 * @public Called by the root and by a bar's buttons.
 */
export async function warmNativeSymbols(
  names: readonly IconName[],
  size: GlyphSize,
  color: r<ColorValue>,
): Promise<void> {
  if (Platform.OS !== "android" || typeof color !== "string") return;
  await Promise.all(
    names.map((name: IconName) => drawNativeSymbol(name, size, color)),
  );
}

/**
 * A symbol as a native component takes it: the SF Symbol for SwiftUI
 * `systemImage` and `Stack.Toolbar`, and on Android the Material Symbol drawn
 * to an image, which is what Compose `Icon` and `Stack.Toolbar` take. The image
 * is null on iOS, with a colour that is not a plain string, and until it is drawn.
 *
 * @public Read by `useNativeSymbol` here, and by the symbol tests directly.
 */
export function nativeSymbolOf(
  name: IconName,
  size: GlyphSize,
  color: r<ColorValue>,
): NativeSymbol {
  const android =
    Platform.OS === "android" && typeof color === "string"
      ? (drawn.get(keyOf(name, size, color)) ?? null)
      : null;
  return { ios: ICONS[name].ios, android };
}

/**
 * The size of a glyph of a role at the text size now on the device: what a
 * native host's symbol is drawn at (`warmNativeSymbols`, `nativeSymbolOf`).
 * The only way to get one, so a size never comes from outside the theme.
 */
export function useGlyphSize(role: IconRole): GlyphSize {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return glyphSizeOf(theme, role, fontScale);
}

/** The text colour a native symbol is drawn in: the label colour, or the quiet one. */
type SymbolTone = "primary" | "secondary";

/**
 * A symbol of a semantic name at a size role in a text colour, for a native
 * bar or control. `size` is the glyph's box in dp (a Compose `Icon` takes it)
 * and the size of the SF Symbol's font on iOS. On Android the image is drawn
 * the first time it is asked for and the caller renders again when it is ready
 * (a bar draws without the icon for that moment; `warmNativeSymbols` draws the
 * bar symbols at start). A failure to draw is reported to Sentry, and the icon
 * stays absent.
 *
 * `unstable_getMaterialSymbolSourceAsync` is expo-symbols' unstable API, and
 * this module is the one place that calls it.
 */
export function useNativeSymbol(
  name: IconName,
  role: IconRole,
  tone: SymbolTone,
): NativeSymbol & { size: GlyphSize } {
  const size = useGlyphSize(role);
  return {
    ...useDrawnSymbol(name, size, useTheme().color.text[tone]),
    size,
  };
}

/**
 * A symbol at an icon's size role and tone, for a native control (a Compose
 * `Icon`, a SwiftUI `Image`): the kit's way to draw a glyph in a native host,
 * so it matches the React Native `Icon` of the same role (ui-library.md §5.4).
 * `size` is the role's box at the text size now on the device: the dp a
 * Compose `Icon` takes on Android, the SF Symbol's font size on iOS (a glyph
 * beside words in SwiftUI takes the words' font instead, which is 1em of it
 * natively). `color` is the tone's, the one disabled colour inside a disabled
 * control.
 */
export function useNativeIcon(
  name: IconName,
  role: IconRole,
  tone?: IconTone,
): NativeSymbol & { size: GlyphSize; color: ColorValue } {
  const theme = useTheme();
  const { disabled } = useControlState();
  const size = useGlyphSize(role);
  const color = toneColor(theme, tone, disabled);
  return { ...useDrawnSymbol(name, size, color), size, color };
}

/** A symbol drawn to an image in a colour, drawn again when the image is ready. */
function useDrawnSymbol(
  name: IconName,
  size: GlyphSize,
  color: r<ColorValue>,
): NativeSymbol {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (
      Platform.OS !== "android" ||
      typeof color !== "string" ||
      nativeSymbolOf(name, size, color).android !== null
    )
      return undefined;
    let live = true;
    void drawNativeSymbol(name, size, color).then(() => {
      if (live) redraw((count: number) => count + 1);
    });
    return () => {
      live = false;
    };
  }, [name, size, color]);
  return nativeSymbolOf(name, size, color);
}
