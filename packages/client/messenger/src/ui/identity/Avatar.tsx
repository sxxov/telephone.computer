import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { networkLabel } from "../../lib/network";
import { HIDDEN } from "../components/a11y";
import { Touchable } from "../primitives/Touchable";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";
import { CornerMark } from "./corner";
import { Face } from "./Face";

/** Where an avatar is drawn: a chat row, a list of people, beside text, a profile header, the picked strip. */
export type AvatarSize = "chatRow" | "list" | "inline" | "header" | "strip";

export type AvatarProps = {
  name: string;
  size: AvatarSize;
  /** What picks the monogram's look when two names match: the chat's or the person's id. */
  seed?: string;
  /** The photo's file; the monogram until it is there. */
  photo?: string;
  /** The network the person or chat is on, at the avatar's corner. */
  badge?: SourceNetwork;
  /** Draws a remove mark at the corner; a screen reader says "Remove" and the name. */
  onRemove?: () => void;
  /** Draws the (+) at the corner: the photo can be set (R3-47). */
  addBadge?: boolean;
  /** Set when the avatar is the only name on screen. */
  accessibilityLabel?: string;
};

/** What a screen reader hears for an avatar that is the only name on screen: the name, and its network. */
function spoken(props: r<AvatarProps>): string | undefined {
  if (props.accessibilityLabel === undefined || props.onRemove !== undefined)
    return undefined;
  return props.badge === undefined
    ? props.accessibilityLabel
    : `${props.accessibilityLabel}, ${networkLabel(props.badge)}`;
}

/** The mark at the bottom corner: the (+) when a photo can be set, else the network's logo. */
function bottomMark(props: r<AvatarProps>, glyph: number, logo: number) {
  if (props.addBadge === true) return { kind: "add" as const, glyph };
  if (props.badge === undefined) return null;
  return { kind: "network" as const, network: props.badge, logo };
}

/**
 * A person's or a chat's photo or monogram at a size role (ui.md 1.4): the
 * neutral monogram (C135) until the photo loads, the network's logo at the
 * bottom corner (R3-39), the (+) there when a photo can be set (R3-47), and a
 * remove mark at the top corner when `onRemove` is set, which makes the whole
 * avatar the button. The marks are ringed in the colour behind the avatar
 * (DC-33). The same circle on both platforms: a person stays a circle in M3
 * Expressive too (ui.md 1.10). `seed` changes nothing: every monogram is the
 * one neutral grey (C135).
 */
export function Avatar(props: r<AvatarProps>) {
  const theme = useTheme();
  const role = marks(theme).avatar[props.size];
  const label = spoken(props);
  const corner = { size: role.corner, offset: role.cornerOffset };
  const bottom = bottomMark(props, role.cornerGlyph, role.cornerLogo);
  const drawn = (
    <View
      {...(label === undefined
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: label,
          })}
      style={{ width: role.size, height: role.size }}
    >
      <Face
        name={props.name}
        size={role.size}
        initials={role.initials}
        fill={theme.color.content.avatarFill}
        ink={theme.color.content.avatarInitials}
        photo={props.photo}
      />
      {bottom === null ? null : (
        <CornerMark {...corner} at="bottom" mark={bottom} />
      )}
      {props.onRemove === undefined ? null : (
        <CornerMark
          {...corner}
          at="top"
          mark={{ kind: "remove", glyph: role.cornerGlyph }}
        />
      )}
    </View>
  );
  if (props.onRemove === undefined) return drawn;
  return (
    <Touchable
      onPress={props.onRemove}
      accessibilityLabel={`Remove ${props.name}`}
    >
      {drawn}
    </Touchable>
  );
}
