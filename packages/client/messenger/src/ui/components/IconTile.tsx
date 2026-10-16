import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import type { IconName } from "../icons";
import { withAlpha } from "../theme/color";
import { AVATAR_TINTS } from "../theme/palette";
import type { Colors } from "../theme/palette";
import type { ColorRole, Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";

/**
 * What the tile says by its colour: a source network (its own fill), a
 * kind of thing (one of the avatar tints, so a kind keeps one tint), or a
 * state: `tint` for an action, `destructive` for a loss, `muted` for something
 * that is done or off.
 */
type IconTileTone =
  | "tint"
  | "destructive"
  | "muted"
  | { network: SourceNetwork }
  | { kind: number };

export type IconTileProps = {
  icon: IconName;
  tone: IconTileTone;
};

type Look = { fill: string; glyph: ColorRole };

/** A wash of the colour behind a glyph of the same colour (12%). */
const WASH = 0.12;

function stateLook(theme: r<Theme>, tone: "tint" | "destructive" | "muted") {
  const colors: r<Colors> = theme.colors;
  const ios = theme.platform === "ios";
  switch (tone) {
    case "tint":
      return {
        fill: ios ? withAlpha(colors.tint, WASH) : colors.tintContainer,
        glyph: ios ? "tint" : "onTintContainer",
      } satisfies Look;
    case "destructive":
      return {
        fill: withAlpha(colors.destructive, WASH),
        glyph: "destructive",
      } satisfies Look;
    case "muted":
      return { fill: colors.fill, glyph: "labelSecondary" } satisfies Look;
  }
}

function lookOf(theme: r<Theme>, tone: r<IconTileTone>): Look {
  if (typeof tone === "string") return stateLook(theme, tone);
  if ("network" in tone)
    return { fill: theme.colors.network[tone.network], glyph: "onTint" };
  return {
    fill: AVATAR_TINTS[tone.kind % AVATAR_TINTS.length]?.background ?? "",
    glyph: "label",
  };
}

/**
 * The small rounded tile that leads a list row: a glyph on a tinted fill, 30
 * pt with an 8 pt radius on iOS, a 40 pt circle on Android. It is decoration:
 * the row's title says what it is.
 */
export function IconTile(props: r<IconTileProps>) {
  const theme = useTheme();
  const size = theme.size.iconTile;
  const look = lookOf(theme, props.tone);
  return (
    <View
      {...HIDDEN}
      style={{
        width: size,
        height: size,
        borderRadius: theme.platform === "ios" ? 8 : size / 2,
        backgroundColor: look.fill,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={props.icon}
        size={theme.size.iconTileGlyph}
        color={look.glyph}
      />
    </View>
  );
}
