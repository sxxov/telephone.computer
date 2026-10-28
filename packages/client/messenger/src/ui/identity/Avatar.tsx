import type { SourceNetwork } from "@common/contracts/source";
import { useContext } from "react";
import { View } from "react-native";
import { networkLabel } from "../../lib/network";
import { HIDDEN } from "../primitives/a11y";
import { Icon } from "../primitives/Icon";
import {
  SurfaceContext,
  plateFill,
  type SurfaceInfo,
} from "../primitives/surfaceContext";
import { Touchable } from "../primitives/Touchable";
import { marks } from "../theme/marks";
import { SHAPE_OF } from "../theme/expressive";
import { useTheme } from "../theme/useTheme";
import { CornerMark } from "./corner";
import { bottomCut, topCut, type Cut } from "./cutout";
import { Face } from "./Face";

/** Where an avatar is drawn: a chat row, a list of people, beside text, a profile header, the picked strip. */
export type AvatarSize =
  | "chatRow"
  | "list"
  | "inline"
  | "header"
  | "strip"
  /** The person's own avatar as a bar button. */
  | "bar";

/**
 * What a hook that reads a photo for a list or a strip returns (C146): its file when read, the error handler to read it
 * again, and `photoPending` while its file is still on its way, so the kit draws the plate in skeleton ink with no
 * initials until the photo (or the real initials) replaces it. A caller passes what its media read says; every kit
 * component that draws an avatar takes it from here.
 */
export type PhotoRead = {
  photo?: string;
  onPhotoError?: () => void;
  photoPending?: boolean;
};

export type AvatarProps = {
  /**
   * The person's or chat's name, for the monogram. A name with no letter in
   * it (none yet, as an account that has not given one: pass "", not a
   * label such as "Your account"; or a bare number) draws the person glyph,
   * or the people glyph for a group, in the monogram's place.
   */
  name: string;
  size: AvatarSize;
  /** The photo's file; the monogram until it is there. */
  photo?: string;
  /** The photo could not be drawn: its owner may read the file again. */
  onPhotoError?: () => void;
  /**
   * The chat or person has a photo and its file is being read, so `photo` is not set yet: the avatar draws its plate
   * with no initials until the photo arrives (never initials, then the photo: T13).
   */
  photoPending?: boolean;
  /**
   * `person` (the default) or `group`: a group chat's avatar takes Material 3
   * Expressive's 4-sided cookie on Android, and a person's stays a circle
   * (ui.md 1.10); every avatar is a circle on iOS.
   */
  kind?: "person" | "group";
  /** The network the person or chat is on, at the avatar's corner. */
  badge?: SourceNetwork;
  /** Draws a remove mark at the corner; a screen reader says "Remove" and the name. */
  onRemove?: () => void;
  /** Draws the (+) at the corner: the photo can be set (R3-47). */
  addBadge?: boolean;
  /** The surface it is drawn on when that is not the context's: a native row's group card, which hosts it. */
  surface?: SurfaceInfo;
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

/** A name with a letter to draw as its monogram; without one the avatar draws a glyph. */
const LETTER = /\p{L}/u;

/** What sits in the monogram's place for a name with no letter: the person, or people for a group. */
function unnamedGlyph(props: r<AvatarProps>) {
  if (LETTER.test(props.name)) return undefined;
  return (
    <Icon
      name={props.kind === "group" ? "people" : "person"}
      size={{ avatar: props.size, part: "glyph" }}
      tone="secondary"
    />
  );
}

/** The mark at the bottom corner: the (+) when a photo can be set, else the network's logo. */
function bottomMark(props: r<AvatarProps>, logo: number) {
  if (props.addBadge === true)
    return { kind: "add" as const, avatar: props.size };
  if (props.badge === undefined) return null;
  return { kind: "network" as const, network: props.badge, logo };
}

/** The circles the corner marks cut out of the face: the bottom mark's, and the remove mark's at the top. */
function cutsOf(
  props: r<AvatarProps>,
  role: r<{ size: number; corner: number; cornerOffset: number }>,
  hasBottom: boolean,
): readonly Cut[] {
  const corner = {
    size: role.size,
    mark: role.corner,
    offset: role.cornerOffset,
  };
  return [
    ...(hasBottom ? [bottomCut(corner)] : []),
    ...(props.onRemove === undefined ? [] : [topCut(corner)]),
  ];
}

/**
 * A person's or a chat's photo or monogram at a size role (ui.md 1.4): the
 * neutral monogram (C135) until the photo loads, the network's logo at the
 * bottom corner (R3-39), the (+) there when a photo can be set (R3-47), and a
 * remove mark at the top corner when `onRemove` is set, which makes the whole
 * avatar the button. The marks are cut out of the avatar, the mark's circle and its gap round it left transparent in the
 * plate and the photo, so what lies behind shows in every state (DC-33). A person is a circle on both platforms; on Android a group chat
 * takes M3 Expressive's 4-sided cookie, its photo seen through the shape
 * (ui.md 1.10). Every monogram is the one neutral grey (C135), on the plate that is a step lighter than the surface
 * the avatar sits on (`plateFill`). A name with no letter draws the person glyph instead.
 */
export function Avatar(props: r<AvatarProps>) {
  const theme = useTheme();
  const around = useContext(SurfaceContext);
  const plate = plateFill(theme, props.surface ?? around);
  const role = marks(theme).avatar[props.size];
  const shape =
    theme.platform === "android" ? SHAPE_OF[props.kind ?? "person"] : "circle";
  const label = spoken(props);
  const corner = { size: role.corner, offset: role.cornerOffset };
  const bottom = bottomMark(props, role.cornerLogo);
  const cuts = cutsOf(props, role, bottom !== null);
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
        fill={plate}
        ink={theme.color.content.avatarInitials}
        photo={props.photo}
        onPhotoError={props.onPhotoError}
        pending={props.photoPending}
        shape={shape}
        cuts={cuts}
        glyph={unnamedGlyph(props)}
      />
      {bottom === null ? null : (
        <CornerMark {...corner} at="bottom" mark={bottom} />
      )}
      {props.onRemove === undefined ? null : (
        <CornerMark
          {...corner}
          at="top"
          mark={{ kind: "remove", avatar: props.size }}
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
