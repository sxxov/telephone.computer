import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Badge } from "./Badge";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { SelectMark } from "./SelectMark";
import { Text } from "./Text";

export type PlanCardProps = {
  name: string;
  /** The price as written, such as "[PRICE]" until the owner sets one. */
  price: string;
  /** "/ month". */
  period: string;
  /** A short note under the price: "Billed monthly, cancel anytime". */
  billing?: string;
  /** A tinted label beside the price: "Save [X]%". */
  badge?: string;
  features: readonly string[];
  /** `large` is the card on the subscription step; `compact` one of several. */
  size?: "large" | "compact";
  /** Present when the card is one of several: it takes the choice. */
  choice?: { selected: boolean; onSelect: () => void };
  layout?: Layout | undefined;
};

/** The disc behind a feature's check, by card size. */
const DISC = { large: 22, compact: 20 } as const;

function Feature(props: r<{ text: string; size: "large" | "compact" }>) {
  const theme = useTheme();
  const disc = DISC[props.size];
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: theme.space.md,
      }}
    >
      <View
        {...HIDDEN}
        style={{
          width: disc,
          height: disc,
          borderRadius: disc / 2,
          backgroundColor: theme.tokens.primary,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="check" size={disc - 8} color="primaryForeground" />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role={props.size === "large" ? "body" : "callout"}>
          {props.text}
        </Text>
      </View>
    </View>
  );
}

function Body(props: r<PlanCardProps>) {
  const theme = useTheme();
  const size = props.size ?? "large";
  const large = size === "large";
  return (
    <View style={{ gap: theme.space.xs }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: theme.space.md,
        }}
      >
        <Text role="title" header>
          {props.name}
        </Text>
        {props.choice !== undefined && (
          <SelectMark checked={props.choice.selected} />
        )}
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: theme.space.md,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "baseline",
            gap: theme.space.sm,
            flexShrink: 1,
          }}
        >
          <Text role={large ? "largeTitle" : "title"}>{props.price}</Text>
          <Text role={large ? "body" : "callout"} color="mutedForeground">
            {props.period}
          </Text>
        </View>
        {props.badge !== undefined && <Badge label={props.badge} />}
      </View>
      {props.billing !== undefined && (
        <Text role="caption" color="mutedForeground">
          {props.billing}
        </Text>
      )}
      <View
        {...HIDDEN}
        style={{
          height: 1,
          marginVertical: theme.space.md,
          backgroundColor: theme.tokens.border,
        }}
      />
      <View style={{ gap: large ? theme.space.md : theme.space.sm }}>
        {props.features.map((feature: string) => (
          <Feature key={feature} text={feature} size={size} />
        ))}
      </View>
    </View>
  );
}

/** How far a chosen plan's ring sits outside the card. */
const RING = 3;

/** A card's radius: Material's larger one on Android. */
function useCardRadius(): number {
  const theme = useTheme();
  return theme.platform === "ios" ? theme.radius.card : theme.radius.sheet;
}

/** A flat card on the surface colour, with room for its content. It holds content, so it is never glass. */
function Card(props: r<{ children: ReactNode; layout?: Layout | undefined }>) {
  const theme = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: theme.tokens.card,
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

/**
 * One of several cards of which one is chosen. The chosen card has a ring
 * around it: a fill laid under the card and showing at its edge, so the ring
 * takes no border and the card keeps its size.
 */
function ChoiceCard(
  props: r<{
    children: ReactNode;
    selected: boolean;
    onPress: () => void;
    layout?: Layout | undefined;
  }>,
) {
  const theme = useTheme();
  const radius = useCardRadius();
  return (
    <View
      style={[
        {
          padding: RING,
          borderRadius: radius + RING,
          backgroundColor: props.selected
            ? theme.tokens.primary
            : "transparent",
        },
        props.layout,
      ]}
    >
      <View
        style={{
          borderRadius: radius,
          overflow: "hidden",
          backgroundColor: theme.tokens.card,
        }}
      >
        <Pressable
          accessibilityRole="radio"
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

/**
 * A plan: its name, price and period, what it includes, each with a check. It
 * is either a card on its own, or one of several where the chosen one has a
 * ring.
 */
export function PlanCard(props: r<PlanCardProps>) {
  if (props.choice === undefined)
    return (
      <Card layout={props.layout}>
        <Body {...props} />
      </Card>
    );
  return (
    <ChoiceCard
      selected={props.choice.selected}
      onPress={props.choice.onSelect}
      layout={props.layout}
    >
      <Body {...props} />
    </ChoiceCard>
  );
}
