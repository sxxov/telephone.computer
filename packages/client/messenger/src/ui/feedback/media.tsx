import { useState } from "react";
import { Image, type ImageProps } from "react-native";
import { concentric } from "../theme/radius";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";

/** The event Image's onLoad hands over (its own type, so its name is never spelled here). */
type LoadEvent = Parameters<NonNullable<ImageProps["onLoad"]>>[0];

/** A picture that shows what the words explain: a demo of the next step (R3-06). */
export type CalloutMedia = {
  /** A bundled picture (`require(…)`) or a file. */
  source: number | { uri: string };
  accessibilityLabel: string;
};

/**
 * The callout's picture, the width of its words and, once it has loaded, as
 * tall as its own shape says, with corners concentric with the callout's.
 */
export function CalloutPicture(props: r<{ media: CalloutMedia }>) {
  const theme = useTheme();
  const roles = marks(theme).callout;
  const [loaded, setLoaded] = useState<number | null>(null);
  const aspect = loaded ?? roles.mediaAspect;
  const { source } = props.media;
  return (
    <Image
      source={typeof source === "number" ? source : { uri: source.uri }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={props.media.accessibilityLabel}
      resizeMode="contain"
      onLoad={(event: r<LoadEvent>) => {
        const { width, height } = event.nativeEvent.source;
        if (width > 0 && height > 0) setLoaded(width / height);
      }}
      style={{
        width: "100%",
        aspectRatio: aspect,
        borderRadius: concentric(theme.radius.card, roles.padding),
      }}
    />
  );
}
