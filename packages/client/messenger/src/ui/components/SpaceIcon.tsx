import type { IconName } from "../icons";
import { Avatar } from "./Avatar";
import type { ShapeChoice } from "./ExpressiveShape";
import { IconTile } from "./IconTile";

export type SpaceIconProps = {
  /**
   * The icon the Space chose: a glyph from the icon table on the Space icon
   * tint at `tone`, or on the avatar's neutral grey when `tone` is null (a
   * colour this app does not know). A null look draws the name's first
   * letter, as an avatar does.
   */
  look: r<{ icon: IconName; tone: number | null }> | null;
  /** The Space's name, for the first letter. */
  name: string;
  size: number;
  /**
   * Android: one of Material 3 Expressive's shapes in place of the circle
   * (`{ role: "space" }`, the 9-sided cookie of ui.md 1.10). iOS keeps the circle.
   */
  shape?: ShapeChoice | undefined;
};

/**
 * @deprecated Use the kit's `SpaceIcon` (`src/ui/identity`, UL-15), at an avatar's size role. Kept until the screen cards move its users.
 *
 * A Space's round icon: its chosen glyph on a tint, or the first letter of its
 * name until it has one. It is decoration: the name beside it says which Space.
 */
export function SpaceIcon(props: r<SpaceIconProps>) {
  const name = props.name.trim() === "" ? "Space" : props.name.trim();
  const shape = props.shape === undefined ? {} : { shape: props.shape };
  if (props.look === null)
    return <Avatar name={name} seed={name} size={props.size} {...shape} />;
  return (
    <IconTile
      round
      size={props.size}
      icon={props.look.icon}
      tone={props.look.tone === null ? "neutral" : { kind: props.look.tone }}
      {...shape}
    />
  );
}
