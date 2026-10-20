import type { SourceNetwork } from "@common/contracts/source";
import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The avatar's size, the remove badge's, and the widest the name may be. */
export const AVATAR_SIZE = 52;
const BADGE = 20;
const NAME_WIDTH = 64;

export type RemovableAvatarProps = {
  /** The full name: it makes the initials and the screen reader's "Remove Mum". */
  name: string;
  seed?: string;
  network?: SourceNetwork;
  /** The short name under the avatar. */
  shortName: string;
  onRemove: () => void;
};

/**
 * @deprecated Use the kit's `Avatar` with `onRemove` (`src/ui/identity`, UL-15); the strip with names is SelectableList's (UL-17). Kept until the screen cards move its users.
 *
 * A chosen chat in the strip of picks: its avatar with a small Close badge and
 * its short name below. Tapping it takes the chat out of the picks.
 */
export function RemovableAvatar(props: r<RemovableAvatarProps>) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Remove ${props.name}`}
      onPress={props.onRemove}
      {...pressFeedback(theme, {
        alignItems: "center",
        gap: theme.space.xs,
        paddingVertical: theme.space.xs,
      })}
    >
      <View style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}>
        <Avatar
          name={props.name}
          size={AVATAR_SIZE}
          {...(props.seed === undefined ? {} : { seed: props.seed })}
          {...(props.network === undefined ? {} : { network: props.network })}
          ring="background"
        />
        <View
          {...HIDDEN}
          style={{
            position: "absolute",
            top: -BADGE / 4,
            right: -BADGE / 4,
            width: BADGE,
            height: BADGE,
            borderRadius: BADGE / 2,
            backgroundColor: theme.tokens.primary,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="close" size={12} color="primaryForeground" />
        </View>
      </View>
      <View style={{ maxWidth: NAME_WIDTH }}>
        <Text role="caption" color="mutedForeground" numberOfLines={1} center>
          {props.shortName}
        </Text>
      </View>
    </Pressable>
  );
}
