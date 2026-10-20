import { View } from "react-native";
import { HIDDEN } from "../components/a11y";
import { Icon as Glyph } from "../components/Icon";
import type { IconName } from "../icons";
import { Text } from "../primitives/Text";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { BARE_GLYPH, tileLook, type TileLook, type TileTone } from "./tones";

export type { TileTone } from "./tones";

export type IconTileProps = (
  | { icon: IconName; label?: never }
  /** A short label in place of a glyph: a step's number. */
  | { label: string; icon?: never }
) & {
  /** `row` leads a row; `hero` heads a page (use `HeroIcon` for the hero shape). */
  size: "row" | "hero";
  tone?: TileTone;
};

/**
 * Whether the tile draws its fill: everywhere but a row's symbol on iOS,
 * which sits bare in the row's fixed column in the label colour (ui.md 6.8).
 * A step's number keeps its circle on both, as it is no symbol.
 */
function filled(theme: r<Theme>, props: r<IconTileProps>): boolean {
  return (
    theme.platform === "android" ||
    props.size === "hero" ||
    props.label !== undefined
  );
}

/** The glyph, or a step's number, centred on the tile. */
function Content(
  props: r<IconTileProps & { look: TileLook; glyph: number; bare: boolean }>,
) {
  if (props.label !== undefined)
    return (
      <Text textStyle="supporting" strong>
        {props.label}
      </Text>
    );
  return (
    <Glyph
      name={props.icon}
      size={props.glyph}
      color={
        props.bare ? BARE_GLYPH[props.tone ?? "neutral"] : props.look.glyph
      }
    />
  );
}

/**
 * A glyph on a tile at a size role (R-11): a row's leading symbol (a 24 dp
 * glyph in a 40 dp circle on Android; on iOS the bare symbol in the row's
 * fixed 30 pt column, ui.md 6.8) or a hero glyph in a circle. The tone is
 * the same grey on both platforms, red only for a loss. It is decoration:
 * the row's title says what it is.
 */
export function IconTile(props: r<IconTileProps>) {
  const theme = useTheme();
  const tone = props.tone ?? "neutral";
  const look = tileLook(theme, tone);
  const box = theme.size.tile[props.size];
  const glyph = theme.size.icon[props.size].glyph;
  const fill = filled(theme, props);
  return (
    <View
      {...HIDDEN}
      style={{
        width: box,
        height: box,
        borderRadius: theme.radius.control,
        alignItems: "center",
        justifyContent: "center",
        ...(fill ? { backgroundColor: look.fill } : {}),
      }}
    >
      <Content {...props} look={look} glyph={glyph} bare={!fill} />
    </View>
  );
}
