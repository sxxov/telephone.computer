import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { initials } from "../../features/media/labels";
import { AVATAR_TINTS } from "../theme/palette";
import type { ColorRole } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { NetworkBadge } from "./NetworkBadge";

/** Initials take this share of the avatar's size. */
const INITIALS_SCALE = 0.35;

export type AvatarProps = {
  /** Who or what it shows: a person or chat name, for the initials. */
  name: string;
  size: number;
  /** Keeps one tint for one chat or person across sorts; the name when absent. */
  seed?: string;
  network?: SourceNetwork;
  /** A drawn photo, over the initials. */
  photo?: ReactNode;
  /** Set when the avatar is the only name on screen; a row beside the name leaves it out. */
  label?: string;
  /** The colour behind the avatar, for the network badge's ring. */
  ring?: ColorRole;
};

/** A stable pick from the tint table (FNV-1a over the seed). */
function tintFor(seed: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  }
  return AVATAR_TINTS[hash % AVATAR_TINTS.length] ?? AVATAR_TINTS[0];
}

/** A round avatar: initials on a light tint, a photo once there is one. */
export function Avatar(props: r<AvatarProps>) {
  const theme = useTheme();
  const tint = tintFor(props.seed ?? props.name);
  const decorative = props.label === undefined;
  return (
    <View
      {...(decorative
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: props.label,
          })}
      style={{ width: props.size, height: props.size }}
    >
      <View
        style={[
          styles.circle,
          {
            borderRadius: props.size / 2,
            backgroundColor: tint?.background,
          },
        ]}
      >
        <Text
          allowFontScaling={false}
          style={[
            styles.initials,
            {
              color: tint?.text,
              fontSize: Math.round(props.size * INITIALS_SCALE),
            },
          ]}
        >
          {initials(props.name)}
        </Text>
        {props.photo}
      </View>
      {props.network !== undefined && (
        <View
          style={[
            styles.badge,
            {
              right: theme.size.networkBadgeOffset,
              bottom: theme.size.networkBadgeOffset,
            },
          ]}
        >
          <NetworkBadge
            network={props.network}
            decorative={decorative}
            {...(props.ring === undefined ? {} : { ring: props.ring })}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  initials: { fontWeight: "600" },
  badge: { position: "absolute" },
});
