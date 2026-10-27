import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { ExpressiveShape, shapeName } from "./shape/ExpressiveShape";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { useTheme } from "../theme/useTheme";
import type { TileTone } from "./IconTile";
import { tileLook } from "./tones";

export type HeroIconProps = {
  icon: IconName;
  /** `neutral` (the default): the chosen grey with the glyph in the label colour; `accent` the accent fill; `destructive` a loss. */
  tone?: TileTone;
};

/**
 * The big glyph that heads a page, an empty state or a list of benefits: the
 * hero glyph (28 pt / 32 dp) at the hero tile's size (56), in each platform's
 * own hero shape (AD0-34): a circle on iOS, Material 3 Expressive's 12-sided
 * cookie on Android (ui.md 1.10). Every hero of the app is this one, so a
 * platform never shows two hero shapes. It is decoration: the title beside it
 * says what it is.
 */
export function HeroIcon(props: r<HeroIconProps>) {
  const theme = useTheme();
  const look = tileLook(theme, props.tone ?? "neutral", "hero");
  const glyph = <Icon name={props.icon} size="hero" tone={look.glyph} />;
  const size = theme.size.tile.hero;
  if (theme.platform === "android")
    return (
      <ExpressiveShape
        shape={shapeName({ role: "hero" })}
        size={size}
        fill={look.fill}
      >
        {glyph}
      </ExpressiveShape>
    );
  return (
    <View
      {...HIDDEN}
      style={{
        width: size,
        height: size,
        borderRadius: theme.radius.control,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: look.fill,
      }}
    >
      {glyph}
    </View>
  );
}
