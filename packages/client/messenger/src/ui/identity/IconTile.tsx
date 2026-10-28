import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { Text } from "../primitives/Text";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HeroIcon } from "./HeroIcon";
import { BARE_GLYPH, tileLook, type TileLook, type TileTone } from "./tones";

export type { TileTone } from "./tones";

export type IconTileProps = (
  | { icon: IconName; label?: never }
  /** A short label in place of a glyph: a step's number. */
  | { label: string; icon?: never }
) & {
  /**
   * `row` leads a row; `hero` heads a page, in the platform's hero shape (`HeroIcon`); `avatar` leads a row in a column
   * of avatars (a member list's "Invite people"), a disc of the avatar's own diameter with the row glyph on it, so one
   * column holds one size of disc.
   */
  size: "row" | "hero" | "avatar";
  tone?: TileTone;
  /** The glyph sits beside a name in the strong weight (a plan's glyph beside its semibold name): on iOS it takes the step above (AD3-1). */
  strong?: boolean;
  /** The glyph is one of the plan glyphs, drawn at one ink height beside the plan's name (`Icon`'s `matched`, AD5-2). */
  matched?: boolean;
};

/**
 * Whether the tile draws its fill: everywhere but a row's symbol on iOS,
 * which sits bare in the row's fixed column in the label colour (ui.md 6.8).
 * A step's number keeps its circle on both, as it is no symbol, and so does an
 * accent row tile, which is the accent circle (AD0-34).
 */
function filled(theme: r<Theme>, props: r<IconTileProps>): boolean {
  return (
    theme.platform === "android" ||
    props.size === "hero" ||
    props.label !== undefined ||
    props.tone === "accent"
  );
}

/** The glyph, or a step's number, centred on the tile. */
function Content(props: r<IconTileProps & { look: TileLook; bare: boolean }>) {
  if (props.label !== undefined)
    return (
      <Text textStyle="supporting" strong>
        {props.label}
      </Text>
    );
  return (
    <Icon
      name={props.icon}
      size={props.size === "avatar" ? "row" : props.size}
      tone={props.bare ? BARE_GLYPH[props.tone ?? "neutral"] : props.look.glyph}
      {...(props.strong === true ? { strong: true } : {})}
      {...(props.matched === true ? { matched: true } : {})}
    />
  );
}

/**
 * A glyph on a tile at a size role (R-11): a row's leading symbol (a 24 dp
 * glyph in a 40 dp circle on Android; on iOS the bare symbol in the row's
 * fixed 30 pt column, ui.md 6.8) or a hero glyph in the hero shape of its
 * platform (`HeroIcon`: a circle on iOS, the cookie on Android). The tone is
 * the same grey on both platforms, red only for a loss. It is decoration:
 * the row's title says what it is.
 */
export function IconTile(props: r<IconTileProps>) {
  const theme = useTheme();
  const tone = props.tone ?? "neutral";
  // A hero glyph is the one hero of the app, in its platform's shape (AD0-34).
  if (props.size === "hero" && props.icon !== undefined)
    return <HeroIcon icon={props.icon} tone={tone} />;
  const role = props.size === "avatar" ? "row" : props.size;
  const look = tileLook(theme, tone, role);
  const box =
    props.size === "avatar" ? theme.size.avatar.list : theme.size.tile[role];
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
      <Content {...props} look={look} bare={!fill} />
    </View>
  );
}
