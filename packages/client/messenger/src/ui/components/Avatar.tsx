import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { initials } from "../../features/media/labels";
import type { ColorRole, Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { NetworkBadge } from "./NetworkBadge";

/** Initials take this share of the avatar's size. */
const INITIALS_SCALE = 0.35;

/** A photo read for the avatar; the media feature's `MediaImage` fits. */
type AvatarImage = {
  /** The file to draw; null until it is ready. */
  uri: string | null;
  /** Changes when a failed file is read again, so the image loads anew. */
  attempt: number;
  onLoad: () => void;
  onError: () => void;
};

export type AvatarProps = {
  /** Who or what it shows: a person or chat name, for the initials. */
  name: string;
  size: number;
  /** Keeps one tint for one chat or person across sorts; the name when absent. */
  seed?: string;
  network?: SourceNetwork;
  /** A drawn photo, over the initials. */
  photo?: ReactNode;
  /** A photo file the avatar draws itself over the initials, once it is ready. */
  image?: AvatarImage;
  /** Set when the avatar is the only name on screen; a row beside the name leaves it out. */
  label?: string;
  /** The colour behind the avatar, for the network badge's ring. */
  ring?: ColorRole;
};

/**
 * A stable pick from the theme's tint table (FNV-1a over the seed), in the
 * current appearance: a pale fill with dark text in light, a deep fill with
 * pale text in dark.
 */
export function tintFor(theme: r<Pick<Theme, "avatarTints">>, seed: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  }
  return theme.avatarTints[hash % theme.avatarTints.length];
}

/** A round avatar: initials on a light tint, a photo once there is one. */
export function Avatar(props: r<AvatarProps>) {
  const theme = useTheme();
  const tint = tintFor(theme, props.seed ?? props.name);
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
        {props.image !== undefined && props.image.uri !== null && (
          // Decorative: the name is spoken by what surrounds the avatar.
          <Image
            key={props.image.attempt}
            accessible={false}
            source={{ uri: props.image.uri }}
            style={styles.photo}
            onLoad={props.image.onLoad}
            onError={props.image.onError}
          />
        )}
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
  photo: StyleSheet.absoluteFill,
  badge: { position: "absolute" },
});
