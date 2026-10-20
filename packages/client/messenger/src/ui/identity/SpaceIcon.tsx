import { shapeName } from "../components/ExpressiveShape";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { marks } from "../theme/marks";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import type { AvatarSize } from "./Avatar";
import { Face } from "./Face";

export type SpaceIconProps = {
  /** The Space's chosen glyph and colour (an index into the Space colours), or none: its initial. */
  look: { icon: IconName; tone: number | null } | null;
  name: string;
  size: AvatarSize;
};

/** The fill and ink of a Space's look: its colour, or the monogram's grey when it has none or one this app does not know. */
function colours(theme: r<Theme>, tone: number | null) {
  const tints = theme.spaceIconTints;
  const tint = tone === null ? undefined : tints[tone % tints.length];
  return tint ?? theme.avatar;
}

/**
 * A Space's glyph on its colour, or its initials on the monogram's grey until
 * it has a glyph, at an avatar's size role. Android draws it in Material 3
 * Expressive's 9-sided cookie (ui.md 1.10); iOS in a circle. It is
 * decoration: the name beside it says which Space.
 */
export function SpaceIcon(props: r<SpaceIconProps>) {
  const theme = useTheme();
  const role = marks(theme).avatar[props.size];
  const name = props.name.trim() === "" ? "Space" : props.name.trim();
  const tint = colours(theme, props.look?.tone ?? null);
  return (
    <Face
      name={name}
      size={role.size}
      initials={role.initials}
      fill={tint.background}
      ink={tint.text}
      shape={
        theme.platform === "android" ? shapeName({ role: "space" }) : undefined
      }
      glyph={
        props.look === null ? undefined : (
          <Icon
            name={props.look.icon}
            size={{ avatar: props.size, part: "glyph" }}
          />
        )
      }
    />
  );
}
