import { ExpressiveShape, shapeName } from "../components/ExpressiveShape";
import { Icon as Glyph } from "../components/Icon";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import type { TileTone } from "./IconTile";
import { tileLook } from "./tones";

export type HeroIconProps = {
  icon: IconName;
  tone?: TileTone;
};

/**
 * The big glyph that heads a page, an empty state or a list of benefits: the
 * hero glyph (28 pt / 32 dp) in Material 3 Expressive's 12-sided cookie at the
 * hero tile's size (56), on both platforms (R3-40, R3-49; ui.md 1.10). It is
 * decoration: the title beside it says what it is.
 */
export function HeroIcon(props: r<HeroIconProps>) {
  const theme = useTheme();
  const look = tileLook(theme, props.tone ?? "accent");
  return (
    <ExpressiveShape
      shape={shapeName({ role: "hero" })}
      size={theme.size.tile.hero}
      fill={look.fill}
    >
      <Glyph
        name={props.icon}
        size={theme.size.icon.hero.glyph}
        color={look.glyph}
      />
    </ExpressiveShape>
  );
}
