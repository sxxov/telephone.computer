import * as Sentry from "@sentry/react-native";
import {
  unstable_getMaterialSymbolSourceAsync,
  type AndroidSymbol,
} from "expo-symbols";
import { useEffect, useState } from "react";
import type { ImageSourcePropType } from "react-native";
import type { TokenName } from "../../ui/theme/theme";
import { useTheme } from "../../ui/theme/useTheme";
import type { Glyph } from "./glyphs";

// Material Symbols drawn to images for the Android bar, by symbol, size and colour.
const drawn = new Map<string, ImageSourcePropType>();

/** Draws a Material Symbol to an image and remembers it. */
async function draw(
  key: string,
  symbol: AndroidSymbol,
  size: number,
  color: string,
): Promise<void> {
  const source = await unstable_getMaterialSymbolSourceAsync(
    symbol,
    size,
    color,
  );
  if (source !== null) drawn.set(key, source);
}

/**
 * A glyph's Material Symbol drawn to an image in a colour token, for
 * Android's bar, which takes an image: null on iOS (the bar takes the SF
 * Symbol's name), with a colour that is not a plain string, and until it is
 * drawn. A failure is reported to Sentry and the button stays absent, as the
 * kit's `useNativeSymbol` does.
 */
export function useGlyphImage(
  glyph: r<Glyph>,
  size: number,
  token: TokenName,
): ImageSourcePropType | null {
  const theme = useTheme();
  const color = theme.tokens[token];
  const key = `${glyph.android}|${String(size)}|${String(color)}`;
  const [, redraw] = useState(0);
  const android = theme.platform === "android" && typeof color === "string";
  useEffect(() => {
    if (!android || drawn.has(key)) return undefined;
    let live = true;
    draw(key, glyph.android, size, color).then(
      () => {
        if (live) redraw((count: number) => count + 1);
      },
      (error: unknown) => Sentry.captureException(error),
    );
    return () => {
      live = false;
    };
  }, [key]);
  return android ? (drawn.get(key) ?? null) : null;
}
