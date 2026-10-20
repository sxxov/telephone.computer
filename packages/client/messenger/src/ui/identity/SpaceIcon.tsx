import type { IconName } from "../icons";
import { SpaceIcon as Glyph } from "../components/SpaceIcon";
import { useTheme } from "../theme/useTheme";
import type { AvatarSize } from "./Avatar";

export type SpaceIconProps = {
  /** The Space's chosen glyph and colour (an index into the Space colours), or none: its initial. */
  look: { icon: IconName; tone: number | null } | null;
  name: string;
  size: AvatarSize;
};

/** A Space's glyph on its colour, or its initial. Stub: today's Space icon at the size role. */
export function SpaceIcon(props: r<SpaceIconProps>) {
  const theme = useTheme();
  return (
    <Glyph
      look={props.look}
      name={props.name}
      size={theme.size.avatar[props.size]}
    />
  );
}
