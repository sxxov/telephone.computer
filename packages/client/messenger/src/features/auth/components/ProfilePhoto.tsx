import { Pressable, View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { Icon } from "../../../ui/components/Icon";
import { hitSlopFor } from "../../../ui/components/hit";
import { pressFeedback } from "../../../ui/components/press";
import { useTheme } from "../../../ui/theme/useTheme";

/** The photo circle's diameter. */
const PHOTO = 112;
/** The (+) button on the photo's corner, and the ring of the page colour that sets it off the photo. */
const ADD = 36;
const ADD_RING = 3;
const ADD_GLYPH = 20;

/** The photo is the person's own file on this phone: nothing to reload when it draws. */
const NOTHING = () => undefined;

export type ProfilePhotoProps = {
  name: string;
  photoUri: string | null;
  /** The system's photo picker is open: the button waits. */
  picking: boolean;
  onPick: () => void;
};

/**
 * The optional photo on "About You" (C137): the picture, or the name's
 * generated initials, with a (+) button on its bottom right corner that opens
 * the system's photo picker, and room round it. The circle is decoration; the
 * button names what it does.
 *
 * The button is a small filled icon button in the primary colour, ringed in
 * the page colour so it reads over the photo. It stays here, not in the kit
 * (DR-08): this page is its only user, and the kit's avatar badges are marks,
 * not buttons.
 */
export function ProfilePhoto(props: r<ProfilePhotoProps>) {
  const theme = useTheme();
  const { tokens, space } = theme;
  // The ring takes the colour the form draws behind the photo.
  const ring =
    theme.platform === "ios" ? tokens.backgroundList : tokens.background;
  const label =
    props.photoUri === null ? "Add a profile photo" : "Change profile photo";
  return (
    <View
      style={{
        alignItems: "center",
        paddingTop: space.lg,
        paddingBottom: space.xxl,
      }}
    >
      <View style={{ width: PHOTO, height: PHOTO }}>
        <Avatar
          name={props.name}
          size={PHOTO}
          {...(props.photoUri === null
            ? {}
            : {
                image: {
                  uri: props.photoUri,
                  attempt: 0,
                  onLoad: NOTHING,
                  onError: NOTHING,
                },
              })}
        />
        <View
          style={{
            position: "absolute",
            right: -ADD_RING,
            bottom: -ADD_RING,
            borderRadius: (ADD + 2 * ADD_RING) / 2,
            padding: ADD_RING,
            backgroundColor: ring,
          }}
        >
          <View
            style={{
              borderRadius: ADD / 2,
              overflow: "hidden",
              backgroundColor: tokens.primary,
              opacity: props.picking ? 0.5 : 1,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{
                disabled: props.picking,
                busy: props.picking,
              }}
              disabled={props.picking}
              hitSlop={hitSlopFor(theme, { width: ADD, height: ADD })}
              onPress={props.onPick}
              {...pressFeedback(
                theme,
                {
                  width: ADD,
                  height: ADD,
                  alignItems: "center",
                  justifyContent: "center",
                },
                { ripple: tokens.pressedOnPrimary },
              )}
            >
              <Icon name="add" size={ADD_GLYPH} color="primaryForeground" />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}
