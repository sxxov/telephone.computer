import { IconTile as Tile } from "../components/IconTile";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";

/** A tile's colour: the quiet grey, the accent for an action, or red for a loss. */
export type TileTone = "neutral" | "accent" | "destructive";

export type IconTileProps = (
  | { icon: IconName; label?: never }
  /** A short label in place of a glyph: a step's number. */
  | { label: string; icon?: never }
) & {
  /** `row` leads a row; `hero` heads a page (use `HeroIcon` for the hero shape). */
  size: "row" | "hero";
  tone?: TileTone;
};

const TONE = {
  neutral: "neutral",
  accent: "tint",
  destructive: "destructive",
} as const;

/** A glyph on a tile at a size role. Stub: today's tile; UL-15 owns it. */
export function IconTile(props: r<IconTileProps>) {
  const theme = useTheme();
  return (
    <Tile
      {...(props.icon === undefined ? {} : { icon: props.icon })}
      {...(props.label === undefined ? {} : { label: props.label })}
      size={theme.size.tile[props.size]}
      tone={TONE[props.tone ?? "neutral"]}
    />
  );
}
