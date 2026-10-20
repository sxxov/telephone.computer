import type { SourceNetwork } from "@common/contracts/source";
import { Avatar } from "../identity/Avatar";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import { ActionTiles, type ActionTile } from "./ActionTiles";

export type ProfileHeaderProps = {
  name: string;
  subtitle?: string;
  /** What picks the monogram's look when two names match. */
  seed?: string;
  photo?: string;
  /** The network at the photo's corner. */
  badge?: SourceNetwork;
  /** The photo can be changed: the (+) at its corner, and pressing it changes it (R3-47). */
  onPhotoPress?: () => void;
  actions?: readonly ActionTile[];
};

/**
 * A person's, chat's or Space's photo, name and subtitle, with its actions as
 * buttons under it (§0 R-13). Stub: the parts in a column; UL-17 owns it.
 */
export function ProfileHeader(props: r<ProfileHeaderProps>) {
  const avatar = (
    <Avatar
      name={props.name}
      size="header"
      addBadge={props.onPhotoPress !== undefined}
      {...(props.seed === undefined ? {} : { seed: props.seed })}
      {...(props.photo === undefined ? {} : { photo: props.photo })}
      {...(props.badge === undefined ? {} : { badge: props.badge })}
    />
  );
  return (
    <Stack gap="item" align="center">
      {props.onPhotoPress === undefined ? (
        avatar
      ) : (
        <Touchable
          onPress={props.onPhotoPress}
          accessibilityLabel="Change photo"
        >
          {avatar}
        </Touchable>
      )}
      <Text textStyle="heading" align="center" heading>
        {props.name}
      </Text>
      {props.subtitle === undefined ? null : (
        <Text textStyle="supporting" tone="secondary" align="center">
          {props.subtitle}
        </Text>
      )}
      {props.actions === undefined ? null : (
        <ActionTiles actions={props.actions} />
      )}
    </Stack>
  );
}
