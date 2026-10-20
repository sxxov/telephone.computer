import { Icon as Glyph } from "../components/Icon";
import type { IconName } from "../icons";
import type { TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

/**
 * An icon's size role (ui-library.md §5.5, §0 R-11): `inline` beside text,
 * `row` leading a row, `button` and `buttonSmall` in buttons, `chip` in a
 * pill, `hero` in a hero tile. The kit resolves each per platform convention.
 */
type IconSize = "inline" | "row" | "button" | "buttonSmall" | "chip" | "hero";

type IconTone =
  "default" | "secondary" | "tertiary" | "destructive" | "onAccent";

export type IconProps = {
  name: IconName;
  size: IconSize;
  tone?: IconTone;
  /** What the glyph says on its own; without it the glyph is decoration. */
  accessibilityLabel?: string;
};

const TOKEN: Record<IconTone, TokenName> = {
  default: "foreground",
  secondary: "mutedForeground",
  tertiary: "mutedForeground",
  destructive: "destructive",
  onAccent: "primaryForeground",
};

/** A symbol at a size role. UL-10 draws it from the roles and retires the numeric `Icon`. */
export function Icon(props: r<IconProps>) {
  const theme = useTheme();
  return (
    <Glyph
      name={props.name}
      size={theme.size.icon[props.size].glyph}
      color={TOKEN[props.tone ?? "default"]}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { label: props.accessibilityLabel })}
    />
  );
}
