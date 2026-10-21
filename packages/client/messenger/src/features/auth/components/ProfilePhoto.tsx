import { Avatar, Stack, Touchable } from "../../../ui";

export type ProfilePhotoProps = {
  name: string;
  photoUri: string | null;
  /** The system's photo picker is open: the button waits. */
  picking: boolean;
  onPick: () => void;
};

/**
 * The optional photo on "About You" (C137): the picture, or the name's
 * generated initials, at the profile header's size with the (+) on its
 * corner (R3-47), centred. The whole photo is the button that opens the
 * system's photo picker, and says what it does.
 */
export function ProfilePhoto(props: r<ProfilePhotoProps>) {
  return (
    <Stack align="center">
      <Touchable
        onPress={props.onPick}
        busy={props.picking}
        feedback="control"
        accessibilityLabel={
          props.photoUri === null
            ? "Add a profile photo"
            : "Change profile photo"
        }
      >
        <Avatar
          name={props.name}
          size="header"
          addBadge
          {...(props.photoUri === null ? {} : { photo: props.photoUri })}
        />
      </Touchable>
    </Stack>
  );
}
