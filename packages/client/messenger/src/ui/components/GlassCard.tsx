import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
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
 * A flat card on the surface colour, with room for its content: a plan. It
 * holds content, so it is no glass (C132: glass is for controls floating over
 * content). The name is the glass card it was; NU-15 renames it with the rest
 * of the kit.
 */
export function GlassCard(props: r<GlassCardProps>) {
  const theme = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: theme.colors.surface,
          borderRadius: useCardRadius(),
          padding: theme.space.lg,
        },
        props.layout,
      ]}
    >
      {props.children}
    </View>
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
      <View
        style={{
          borderRadius: radius,
          overflow: "hidden",
          backgroundColor: theme.colors.surface,
        }}
      >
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
      </View>
    </View>
  );
}
