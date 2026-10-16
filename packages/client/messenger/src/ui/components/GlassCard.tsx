import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";

/** How far a selected card's ring sits outside the card. */
const RING = 3;

export type GlassCardProps = {
  children: ReactNode;
  layout?: Layout | undefined;
};

/** A floating card's radius: Material's larger one on Android. */
function useCardRadius(): number {
  const theme = useTheme();
  return theme.platform === "ios" ? theme.radius.card : theme.radius.sheet;
}

/**
 * A card of glass on iOS and a flat tonal surface on Android, with room for
 * its content: an explanation or a plan.
 */
export function GlassCard(props: r<GlassCardProps>) {
  const theme = useTheme();
  return (
    <GlassSurface radius={useCardRadius()} layout={props.layout}>
      <View style={{ padding: theme.space.lg }}>{props.children}</View>
    </GlassSurface>
  );
}

export type SelectableCardProps = {
  children: ReactNode;
  selected: boolean;
  /** What a screen reader says for the card as a whole; without it, the card's own text. */
  label?: string;
  onPress: () => void;
  layout?: Layout | undefined;
};

/**
 * One of several cards of which one is chosen. The chosen card has a tint
 * ring around it: a tint fill laid under the card and showing at its edge, so
 * the ring takes no border and the card keeps its size.
 */
export function SelectableCard(props: r<SelectableCardProps>) {
  const theme = useTheme();
  const radius = useCardRadius();
  return (
    <View
      style={[
        {
          padding: RING,
          borderRadius: radius + RING,
          backgroundColor: props.selected ? theme.colors.tint : "transparent",
        },
        props.layout,
      ]}
    >
      <GlassSurface radius={radius} interactive>
        <Pressable
          accessibilityRole="radio"
          {...(props.label === undefined
            ? {}
            : { accessibilityLabel: props.label })}
          accessibilityState={{ checked: props.selected }}
          onPress={props.onPress}
          {...pressFeedback(theme, {
            paddingHorizontal: theme.space.lg,
            paddingVertical: theme.space.lg,
          })}
        >
          {props.children}
        </Pressable>
      </GlassSurface>
    </View>
  );
}
