import type { AndroidSymbol, SFSymbol } from "expo-symbols";

/** A symbol on each platform, as the kit's icon table holds them. */
export type Glyph = { readonly ios: SFSymbol; readonly android: AndroidSymbol };

/**
 * Remember this's symbol (C137): a cloud, the owner's "cloud/thinking-looking
 * icon", on both platforms. The kit's icon table (`src/ui/icons.ts`) belongs
 * to DR-01 while it is rebuilt, so the glyph lives here for now; DR-08 folds
 * it into the table as `remember`, with its bar image in `BAR_SYMBOLS`, and
 * this module and `glyph-image.ts` go.
 */
export const REMEMBER_GLYPH: Glyph = { ios: "cloud", android: "cloud" };
