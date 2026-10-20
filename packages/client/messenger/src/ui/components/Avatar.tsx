import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { type ColorValue, Image, StyleSheet, Text, View } from "react-native";
import { initials } from "../../lib/names";
import type { TokenName, Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import {
  ExpressiveShape,
  ShapeCutout,
  shapeName,
  type ShapeChoice,
} from "./ExpressiveShape";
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
  /** Identifies one chat or person; the monogram is one neutral grey for all of them, so it changes no colour. */
  seed?: string;
  network?: SourceNetwork;
  /** A drawn photo, over the initials. */
  photo?: ReactNode;
  /** A photo file the avatar draws itself over the initials, once it is ready. */
  image?: AvatarImage;
  /** Set when the avatar is the only name on screen; a row beside the name leaves it out. */
  label?: string;
  /** The colour behind the avatar, for the network badge's ring and around a shaped photo. */
  ring?: TokenName;
  /**
   * Android: one of Material 3 Expressive's shapes, by name or by what the
   * avatar shows (`{ role: "group" }`, ui.md 1.10). A person stays a circle;
   * iOS avatars are always circles.
   */
  shape?: ShapeChoice;
};

/** The initials, the drawn photo and the photo file, each filling the avatar and centred in it. */
function Face(props: r<AvatarProps & { ink: ColorValue }>) {
  // A drawn photo (a glyph) takes the initials' place; a photo file draws
  // over them, so they show until it has loaded.
  return (
    <>
      {props.photo === undefined && (
        <Text
          allowFontScaling={false}
          style={[
            styles.initials,
            {
              color: props.ink,
              fontSize: Math.round(props.size * INITIALS_SCALE),
            },
          ]}
        >
          {initials(props.name)}
        </Text>
      )}
      {props.photo !== undefined && (
        <View style={styles.centre}>{props.photo}</View>
      )}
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
    </>
  );
}

/** The avatar in one of Material's shapes: the grey shape, and a photo seen through it. */
function ShapedFace(props: r<AvatarProps & { shape: ShapeChoice }>) {
  const theme = useTheme();
  const hasPhoto =
    props.photo !== undefined ||
    (props.image !== undefined && props.image.uri !== null);
  return (
    <View style={styles.circle}>
      <ExpressiveShape
        shape={props.shape}
        size={props.size}
        fill={theme.avatar.background}
      >
        <Face {...props} ink={theme.avatar.text} />
      </ExpressiveShape>
      {hasPhoto && (
        <ShapeCutout
          shape={props.shape}
          size={props.size}
          around={theme.tokens[props.ring ?? "backgroundList"]}
        />
      )}
    </View>
  );
}

/**
 * @deprecated Use the kit's `Avatar` (`src/ui/identity`, UL-15), with size roles and its marks at the corners. Kept until the screen cards move its users.
 *
 * A round avatar: initials on a neutral grey, a photo once there is one; on Android, optionally an expressive shape.
 */
export function Avatar(props: r<AvatarProps>) {
  const theme = useTheme();
  const tint = theme.avatar;
  const decorative = props.label === undefined;
  const shaped =
    theme.platform === "android" &&
    props.shape !== undefined &&
    shapeName(props.shape) !== "circle";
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
      {shaped && props.shape !== undefined ? (
        <ShapedFace {...props} shape={props.shape} />
      ) : (
        <View
          style={[
            styles.circle,
            {
              borderRadius: props.size / 2,
              backgroundColor: tint.background,
            },
          ]}
        >
          <Face {...props} ink={tint.text} />
        </View>
      )}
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
  centre: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: { position: "absolute" },
});
