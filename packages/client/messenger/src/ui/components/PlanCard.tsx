import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Badge } from "./Badge";
import { GlassCard, SelectableCard } from "./GlassCard";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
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
          backgroundColor: theme.colors.tint,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="check" size={disc - 8} color="onTint" />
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
          <Text role={large ? "body" : "callout"} color="labelSecondary">
            {props.period}
          </Text>
        </View>
        {props.badge !== undefined && <Badge label={props.badge} />}
      </View>
      {props.billing !== undefined && (
        <Text role="caption" color="labelSecondary">
          {props.billing}
        </Text>
      )}
      <View
        {...HIDDEN}
        style={{
          height: 1,
          marginVertical: theme.space.md,
          backgroundColor: theme.colors.separator,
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

/**
 * A plan: its name, price and period, what it includes, each with a check. It
 * is either a card on its own, or one of several where the chosen one has a
 * tint ring.
 */
export function PlanCard(props: r<PlanCardProps>) {
  if (props.choice === undefined)
    return (
      <GlassCard layout={props.layout}>
        <Body {...props} />
      </GlassCard>
    );
  return (
    <SelectableCard
      selected={props.choice.selected}
      onPress={props.choice.onSelect}
      layout={props.layout}
    >
      <Body {...props} />
    </SelectableCard>
  );
}
