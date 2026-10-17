import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import type { IconName } from "../icons";
import type { ColorValue } from "react-native";
import { networkFill, type Theme, type TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * What the tile says by its colour: a source network (its own fill), a
 * Space icon's colour (its place in the theme's `spaceIconTints`, which is a
 * person's own choice), or a state: `tint` for an action, `destructive` for a
 * loss, `muted` for something that is done or off, `neutral` for the avatar's
 * grey where there is no colour to say (a Space icon whose colour is unknown).
 */
type IconTileTone =
  | "tint"
  | "destructive"
  | "muted"
  | "neutral"
  | { network: SourceNetwork }
  | { kind: number };

export type IconTileProps = {
  /** A glyph, or a short label such as a step's number (`label`): one of the two. */
  icon?: IconName;
  label?: string;
  /** Defaults to `tint`. */
  tone?: IconTileTone;
  /**
   * A circle in place of the list row's rounded tile, for the first run's
   * pages and illustrations. It is 36 pt unless `size` says otherwise.
   */
  round?: boolean;
  size?: number;
};

/** The first run's round tile, and the glyph's share of any custom size. */
const ROUND_SIZE = 36;
const GLYPH_SHARE = 0.5;

type Look = { fill: ColorValue; glyph: TokenName };

/** A wash of the colour behind a glyph of the same colour is a token of its own. */
function stateLook(
  theme: r<Theme>,
  tone: "tint" | "destructive" | "muted" | "neutral",
) {
  const { tokens } = theme;
  const ios = theme.platform === "ios";
  switch (tone) {
    case "tint":
      return {
        fill: tokens.accent,
        glyph: ios ? "primary" : "accentForeground",
      } satisfies Look;
    case "destructive":
      return {
        fill: tokens.destructiveWash,
        glyph: "destructive",
      } satisfies Look;
    case "muted":
      return { fill: tokens.muted, glyph: "mutedForeground" } satisfies Look;
    case "neutral":
      return {
        fill: theme.avatar.background,
        glyph: "foreground",
      } satisfies Look;
  }
}

function lookOf(theme: r<Theme>, tone: r<IconTileTone>): Look {
  if (typeof tone === "string") return stateLook(theme, tone);
  if ("network" in tone)
    return { fill: networkFill(theme, tone.network), glyph: "fixedForeground" };
  return {
    fill:
      theme.spaceIconTints[tone.kind % theme.spaceIconTints.length]
        ?.background ?? theme.tokens.muted,
    glyph: "foreground",
  };
}

/**
 * The small rounded tile that leads a list row: a glyph on a tinted fill, 30
 * pt with an 8 pt radius on iOS, a 40 pt circle on Android. `round` makes it a
 * circle of any size, and `label` puts a step's number in it. It is
 * decoration: the row's title says what it is.
 */
export function IconTile(props: r<IconTileProps>) {
  const theme = useTheme();
  const round = props.round === true;
  const size = props.size ?? (round ? ROUND_SIZE : theme.size.iconTile);
  const look = lookOf(theme, props.tone ?? "tint");
  const glyph =
    props.size === undefined
      ? round
        ? Math.round(size * GLYPH_SHARE)
        : theme.size.iconTileGlyph
      : Math.round(size * GLYPH_SHARE);
  return (
    <View
      {...HIDDEN}
      style={{
        width: size,
        height: size,
        borderRadius: round || theme.platform === "android" ? size / 2 : 8,
        backgroundColor: look.fill,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.icon !== undefined && (
        <Icon name={props.icon} size={glyph} color={look.glyph} />
      )}
      {props.label !== undefined && (
        <Text role="callout" strong>
          {props.label}
        </Text>
      )}
    </View>
  );
}
