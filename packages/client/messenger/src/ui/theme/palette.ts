import { DynamicColorIOS, PlatformColor, type ColorValue } from "react-native";
import { COLOR_ROLES } from "./colors";
import type { IosSource, Scheme, TokenSpec } from "./spec";
import {
  AVATAR,
  SPACE_ICON_TINTS,
  TOKENS,
  type AvatarTintSpec,
  type TokenName,
} from "./tokens";

type PlatformName = "ios" | "android";

/** A tree of colour specs, resolved: every spec becomes the colour a view draws. */
type Resolved<Tree> = {
  readonly [Key in keyof Tree]: Tree[Key] extends TokenSpec
    ? ColorValue
    : Resolved<Tree[Key]>;
};

/**
 * The semantic colour roles of a platform and appearance (`colors.ts`). On
 * iOS a colour is a system colour or a dynamic colour, so it is an opaque
 * value, never a string: draw it, never parse or mix it.
 */
export type ColorRoles = Resolved<typeof COLOR_ROLES>;

/** @deprecated Theme v1's tokens, by name (`tokens.ts`); read `ColorRoles`. */
export type Tokens = Record<TokenName, ColorValue>;

export type AvatarTint = { background: ColorValue; text: ColorValue };

/**
 * A system colour, a dynamic light and dark pair (with the pair Increase
 * Contrast draws, where there is one), or a plain colour that is the same in
 * both.
 */
function iosValue(source: r<IosSource>): ColorValue {
  if (source.system !== undefined) return PlatformColor(source.system);
  if (source.light === source.dark) return source.light;
  return DynamicColorIOS({
    light: source.light,
    dark: source.dark,
    ...(source.highContrast === undefined
      ? {}
      : {
          highContrastLight: source.highContrast.light,
          highContrastDark: source.highContrast.dark,
        }),
  });
}

function valueOf(
  platform: PlatformName,
  scheme: Scheme,
  spec: r<TokenSpec>,
): ColorValue {
  return platform === "ios" ? iosValue(spec.ios) : spec.android[scheme];
}

function isSpec(node: object): node is TokenSpec {
  return "ios" in node && "android" in node;
}

/** Each spec of a tree, once, with the colour it resolves to. */
function resolveLeaves(
  tree: object,
  resolve: (spec: r<TokenSpec>) => ColorValue,
): [object, ColorValue][] {
  return Object.values(tree).flatMap((node: object) =>
    isSpec(node)
      ? [[node, resolve(node)] as [object, ColorValue]]
      : resolveLeaves(node, resolve),
  );
}

/** The tree with each spec replaced by its colour. */
function mapTree(
  tree: object,
  colours: ReadonlyMap<object, ColorValue>,
): object {
  return Object.fromEntries(
    Object.entries(tree).map(([name, node]: readonly [string, object]) => [
      name,
      isSpec(node) ? colours.get(node) : mapTree(node, colours),
    ]),
  );
}

/**
 * The roles of a platform and appearance, and the deprecated tokens. A token
 * is a role's own spec, so it resolves to the very same colour value.
 */
export function resolveColors(
  platform: PlatformName,
  scheme: Scheme,
): { color: ColorRoles; tokens: Tokens } {
  const colours = new Map<object, ColorValue>(
    resolveLeaves(COLOR_ROLES, (spec: r<TokenSpec>) =>
      valueOf(platform, scheme, spec),
    ),
  );
  const entries = Object.entries(TOKENS) as [TokenName, TokenSpec][];
  const tokens = Object.fromEntries(
    entries.map(([name, spec]: readonly [TokenName, TokenSpec]) => [
      name,
      colours.get(spec) ?? valueOf(platform, scheme, spec),
    ]),
  ) as Tokens;
  return { color: mapTree(COLOR_ROLES, colours) as ColorRoles, tokens };
}

function tintOf(
  platform: PlatformName,
  scheme: Scheme,
  tint: r<AvatarTintSpec>,
): AvatarTint {
  return {
    background: valueOf(platform, scheme, tint.background),
    text: valueOf(platform, scheme, tint.text),
  };
}

/** The avatar monogram of a platform and appearance: one neutral pair (C135). */
export function avatarOf(platform: PlatformName, scheme: Scheme): AvatarTint {
  return tintOf(platform, scheme, AVATAR);
}

/** The colours a Space icon can take, of a platform and appearance. */
export function spaceIconTintsOf(
  platform: PlatformName,
  scheme: Scheme,
): AvatarTint[] {
  return SPACE_ICON_TINTS.map((tint: AvatarTintSpec) =>
    tintOf(platform, scheme, tint),
  );
}
