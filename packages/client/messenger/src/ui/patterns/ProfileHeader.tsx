import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Pending } from "../feedback/pending";
import { Avatar } from "../identity/Avatar";
import { SpaceIcon, type SpaceIconProps } from "../identity/SpaceIcon";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import { useTheme } from "../theme/useTheme";
import { ActionTiles, type ActionTile } from "./ActionTiles";
import { pendingProfile } from "./ProfileSkeleton";

export type ProfileHeaderProps = {
  name: string;
  /**
   * The name the photo's monogram is drawn from, when it differs from the
   * heading: an account with no name yet shows "Your account" as its heading
   * and passes "" here, so the photo is the person glyph. Defaults to `name`.
   */
  photoName?: string;
  subtitle?: string;
  photo?: string;
  /** The photo could not be drawn: its owner may read the file again. */
  onPhotoError?: () => void;
  /** The photo's file is still being read (C146): the plate in skeleton ink with no initials, then the photo (`PhotoRead`). */
  photoPending?: boolean;
  /**
   * The subtitle ("12 members") has not arrived (C146): one line of ink at the subtitle's own size under its own
   * shimmer, so the header is its final height and the words replace the bar in place.
   */
  subtitlePending?: boolean;
  /** A group chat's photo takes the group's shape on Android (`Avatar kind`). */
  kind?: "person" | "group";
  /** The network at the photo's corner. */
  badge?: SourceNetwork;
  /**
   * A Space's header (AD0-113): the Space's icon (its glyph on its colour, or
   * null for its initial) in the photo's place, so a Space opens with its
   * icon, name, member count and actions as a person's profile does.
   */
  spaceLook?: SpaceIconProps["look"];
  /** The photo (or the Space's icon) can be changed: the (+) at its corner, and pressing it changes it (R3-47). */
  onPhotoPress?: () => void;
  actions?: readonly ActionTile[];
  /**
   * The profile is still being read (`pendingProfile`): its words are blank
   * stand-ins that give the block its real height, and `FormProfile` draws its
   * skeleton over it, then fades the skeleton out over the profile that replaces
   * the stand-ins (OWN-6, T13).
   */
  pending?: boolean;
};

/** The photo, or a Space's icon, pressable when it can be changed. */
function Photo(props: r<ProfileHeaderProps>) {
  const space = props.spaceLook !== undefined;
  const avatar = space ? (
    <SpaceIcon
      look={props.spaceLook ?? null}
      name={props.name}
      size="header"
      addBadge={props.onPhotoPress !== undefined}
    />
  ) : (
    <Avatar
      name={props.photoName ?? props.name}
      size="header"
      addBadge={props.onPhotoPress !== undefined}
      {...(props.photo === undefined ? {} : { photo: props.photo })}
      {...(props.onPhotoError === undefined
        ? {}
        : { onPhotoError: props.onPhotoError })}
      {...(props.kind === undefined ? {} : { kind: props.kind })}
      {...(props.badge === undefined ? {} : { badge: props.badge })}
      {...(props.photoPending === true ? { photoPending: true } : {})}
    />
  );
  if (props.onPhotoPress === undefined) return avatar;
  return (
    <Touchable
      onPress={props.onPhotoPress}
      accessibilityLabel={`${space ? "Change icon" : "Change photo"}, ${props.name}`}
    >
      {avatar}
    </Touchable>
  );
}

/**
 * A person's, chat's or Space's header, the same structure on both platforms
 * (§0 R-12): the photo (or a Space's icon) at the header size with its
 * network or (+) at the corner, the name centred under it as a heading, the subtitle in the
 * secondary tone, then its actions as equal tiles across the content's width
 * (`ActionTiles`, §0 R-13). Its container gives it its side margins.
 */
function ProfileHeaderView(props: r<ProfileHeaderProps>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center" }}>
      <ProfileFace {...props} />
      {props.actions === undefined || props.actions.length === 0 ? null : (
        <View style={{ alignSelf: "stretch", marginTop: theme.spacing[4] }}>
          <ActionTiles actions={props.actions} />
        </View>
      )}
    </View>
  );
}

/**
 * A person's, chat's or Space's header (see `ProfileHeaderView`). `ProfileHeader.pending({ actions, space })` is the
 * props of one still being read: blank stand-ins at the header's real height, which `FormScreen profile` draws under a
 * skeleton and then fades out, so nothing moves when the profile arrives (OWN-6, T13).
 */
export const ProfileHeader = Object.assign(ProfileHeaderView, {
  pending: pendingProfile,
});

/**
 * The header's photo, name and subtitle, centred: the part of it that is a
 * React Native view, which a native form hosts (`FormProfile`) while it draws
 * the actions as its own row.
 */
export function ProfileFace(props: r<ProfileHeaderProps>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center" }}>
      <Photo {...props} />
      <View style={{ marginTop: theme.spacing[3], gap: theme.spacing[0.5] }}>
        <Text textStyle="heading" align="center" heading>
          {props.name}
        </Text>
        {props.subtitle !== undefined ? (
          <Text textStyle="supporting" tone="secondary" align="center">
            {props.subtitle}
          </Text>
        ) : props.subtitlePending === true ? (
          <View style={{ alignItems: "center" }}>
            <Pending.Subtitle box />
          </View>
        ) : null}
      </View>
    </View>
  );
}
