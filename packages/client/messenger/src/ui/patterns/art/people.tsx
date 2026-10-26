import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { View } from "react-native";
import { BrandArt } from "../../identity/art/BrandArt";
import { Icon } from "../../primitives/Icon";
import type { IconName } from "../../icons";
import type { IconTone } from "../../primitives/tone";
import { useTheme } from "../../theme/useTheme";
import { InlineDisc, useArtScale } from "./parts";

// More pieces for the pictures (UL-24): people, their messages and a phone,
// in the 350 by 280 design's points, scaled with it.

/** A person's avatar in a chat line: the neutral monogram grey (C135), with the app's logo on its corner as the chat list badges a chat. */
export function Person(props: r<{ size: number; network?: SourceNetwork }>) {
  const scale = useArtScale();
  const size = props.size * scale;
  // The badge is under half the avatar, hung a little past its corner.
  const badge = (props.size * 4) / 9;
  return (
    <View style={{ width: size, height: size }}>
      <InlineDisc size={props.size} fill="avatar" />
      {props.network === undefined ? null : (
        <BrandArt
          network={props.network}
          size={badge * scale}
          layout={{
            position: "absolute",
            right: -2 * scale,
            bottom: -2 * scale,
          }}
        />
      )}
    </View>
  );
}

/** People side by side, each tucked under the one before and told apart by a ring of the card colour under it (never a border). */
export function People(props: r<{ count: number; size: number }>) {
  const theme = useTheme();
  const scale = useArtScale();
  const size = props.size * scale;
  const inner = size - 4 * scale;
  return (
    <View style={{ flexDirection: "row" }}>
      {Array.from({ length: props.count }, (_, index: number) => (
        <View
          key={index}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            marginLeft: index === 0 ? 0 : -8 * scale,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.color.surface.screen.raised,
          }}
        >
          <View
            style={{
              width: inner,
              height: inner,
              borderRadius: inner / 2,
              backgroundColor: theme.avatar.background,
            }}
          />
        </View>
      ))}
    </View>
  );
}

/** A message as a bare bubble shape: the person's own on the right in the bubble-out colour, another's on the left. */
export function Message(props: r<{ width: number; mine?: boolean }>) {
  const theme = useTheme();
  const scale = useArtScale();
  const mine = props.mine === true;
  return (
    <View
      style={{
        width: props.width * scale,
        height: (mine ? 26 : 30) * scale,
        borderRadius: 14 * scale,
        backgroundColor: mine
          ? theme.color.accent.fill
          : theme.color.surface.screen.raised,
        alignSelf: mine ? "flex-end" : "flex-start",
      }}
    />
  );
}

/** A phone's screen inside a panel: the muted fill with rounded corners, its pieces stacked down from the top, centred. */
export function Screen(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const scale = useArtScale();
  return (
    <View
      style={{
        flex: 1,
        borderRadius: 26 * scale,
        backgroundColor: theme.color.surface.screen.inset,
        padding: 12 * scale,
        paddingTop: 32 * scale,
        gap: 8 * scale,
        alignItems: "center",
      }}
    >
      {props.children}
    </View>
  );
}

/** A symbol on its own in a picture, in one of the theme's colours. */
export function Glyph(
  props: r<{ icon: IconName; size: number; tone?: IconTone }>,
) {
  const scale = useArtScale();
  return (
    <Icon
      name={props.icon}
      size={{ points: Math.round(props.size * scale) }}
      tone={props.tone ?? "accent"}
    />
  );
}
