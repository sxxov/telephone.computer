import { Image, StyleSheet, Text, View } from "react-native";
import type { MediaImage } from "../api";
import { initials } from "../labels";

export type AvatarProps = {
  /** Who or what the avatar shows: a chat's title. */
  name: string;
  image: MediaImage;
  size: number;
};

/**
 * A round avatar: the photo once it drew, the name's initials until then or
 * without one. Only a drawn photo is labelled, so a label on screen means
 * the photo shows.
 */
export function Avatar(props: r<AvatarProps>) {
  const { image, size } = props;
  const box = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View style={[styles.circle, box]}>
      <Text style={[styles.initials, { fontSize: size * 0.38 }]}>
        {initials(props.name)}
      </Text>
      {image.uri !== null && (
        <Image
          key={image.attempt}
          source={{ uri: image.uri }}
          style={[StyleSheet.absoluteFill, box]}
          accessible={image.drawn}
          accessibilityRole="image"
          accessibilityLabel={
            image.drawn ? `Photo of ${props.name}` : undefined
          }
          onLoad={image.onLoad}
          onError={image.onError}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: "#c9d6df",
  },
  initials: { color: "#204d75", fontWeight: "600" },
});
