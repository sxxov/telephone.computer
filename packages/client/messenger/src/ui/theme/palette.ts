import type { SourceNetwork } from "@common/contracts/source";
import { DynamicColorIOS, PlatformColor, type ColorValue } from "react-native";
import {
  AVATAR,
  NETWORK_TOKEN,
  ROLE_TOKEN,
  SPACE_ICON_TINTS,
  TOKENS,
  type AvatarTintSpec,
  type ColorRole,
  type IosSource,
  type Scheme,
  type TokenName,
  type TokenSpec,
} from "./tokens";

type PlatformName = "ios" | "android";

/** Every design-system token, resolved for one platform and appearance. */
export type Tokens = Record<TokenName, ColorValue>;

/**
 * The colour roles every component reads, each one a token under another name
 * (NU-01 step 4). On iOS a colour is a system colour or a dynamic colour, so
 * it is an opaque value, never a string: draw it, never parse or mix it.
 */
export type Colors = Record<ColorRole, ColorValue> & {
  network: Record<SourceNetwork, ColorValue>;
};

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

/**
 * The tokens of a platform and appearance. iOS tokens adapt to the system
 * appearance themselves, so both of its schemes give the same values.
 */
export function resolveTokens(platform: PlatformName, scheme: Scheme): Tokens {
  const entries = Object.entries(TOKENS) as [TokenName, TokenSpec][];
  return Object.fromEntries(
    entries.map(([name, spec]: readonly [TokenName, TokenSpec]) => [
      name,
      valueOf(platform, scheme, spec),
    ]),
  ) as Tokens;
}

/** The colour roles of a set of tokens. */
export function colorsOf(tokens: r<Tokens>): Colors {
  const roles = Object.entries(ROLE_TOKEN) as [ColorRole, TokenName][];
  const fromRoles = Object.fromEntries(
    roles.map(([role, token]: readonly [ColorRole, TokenName]) => [
      role,
      tokens[token],
    ]),
  ) as Record<ColorRole, ColorValue>;
  return {
    ...fromRoles,
    network: {
      whatsapp: tokens[NETWORK_TOKEN.whatsapp],
      instagram: tokens[NETWORK_TOKEN.instagram],
      facebook_messenger: tokens[NETWORK_TOKEN.facebook_messenger],
    },
  };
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
