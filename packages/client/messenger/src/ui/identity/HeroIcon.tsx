import { IconTile as Tile } from "../components/IconTile";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import type { TileTone } from "./IconTile";

export type HeroIconProps = {
  icon: IconName;
  tone?: TileTone;
};

const TONE = {
  neutral: "neutral",
  accent: "tint",
  destructive: "destructive",
} as const;

/**
 * The big glyph that heads a page or an empty state, in the hero shape. Stub:
 * today's tile in the hero role's shape on Android; UL-15 gives iOS the shape too.
 */
export function HeroIcon(props: r<HeroIconProps>) {
  const theme = useTheme();
  return (
    <Tile
      icon={props.icon}
      size={theme.size.tile.hero}
      tone={TONE[props.tone ?? "accent"]}
      shape={{ role: "hero" }}
    />
  );
}
