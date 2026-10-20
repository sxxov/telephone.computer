/**
 * How a colour is written down: a light and a dark value per platform. This
 * file is plain data, so it loads without React Native; `palette.ts` turns a
 * spec into the colour a view draws.
 *
 * - iOS: a spec with a `system` name resolves to that system colour
 *   (`PlatformColor`), which adapts to light, dark and Increase Contrast by
 *   itself. Every other spec resolves to `DynamicColorIOS`. Greys the app picks
 *   are never system colours, because the system's greys lean blue (§0 R-2).
 * - Android: a monochrome Material 3 light and dark pair, picked with the scheme.
 *
 * `light` and `dark` are always the values drawn, which the contrast tests
 * read; for a system colour they never reach a view.
 */
export type Scheme = "light" | "dark";

export type Pair = { readonly light: string; readonly dark: string };

/**
 * An iOS value: a system colour by name, or the two values it is drawn from.
 * `highContrast` is what Increase Contrast draws instead, for a colour that is
 * not a system colour.
 */
export type IosSource = Pair & {
  readonly system?: string;
  readonly highContrast?: Pair;
};

export type TokenSpec = { readonly ios: IosSource; readonly android: Pair };

/** A system colour, with the values the system draws for it. */
export function system(name: string, light: string, dark: string): IosSource {
  return { system: name, light, dark };
}

/** A colour with no system equivalent, drawn from its own two values. */
export function dynamic(pair: r<Pair>, highContrast?: r<Pair>): IosSource {
  return highContrast === undefined
    ? { light: pair.light, dark: pair.dark }
    : { light: pair.light, dark: pair.dark, highContrast };
}

/** The same pair on both platforms: iOS draws it dynamically. */
export function both(pair: r<Pair>, highContrast?: r<Pair>): TokenSpec {
  return { ios: dynamic(pair, highContrast), android: pair };
}

/** A pair on each platform. */
export function each(ios: r<IosSource>, android: r<Pair>): TokenSpec {
  return { ios, android };
}
