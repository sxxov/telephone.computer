import { View } from "react-native";
import { ExpressiveShape } from "../../../../ui/components/ExpressiveShape";
import { Icon } from "../../../../ui/components/Icon";
import { IconTile } from "../../../../ui/components/IconTile";
import { Text } from "../../../../ui/components/Text";
import { LIST } from "../../../../ui/theme/expressive";
import { useListSurface } from "../../../../ui/theme/surface";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { PlanOffer } from "../../plans";
import { PLAN_ICONS } from "../../space-plan";

export type PlanHeroProps = {
  offer: r<PlanOffer>;
  /** The Space the plan is for, by name. */
  spaceName: string;
};

/** The size of the plan's icon above its name. */
const PLAN_ICON = 64;
/** Android: the plan's mark, in M3 Expressive's hero shape, and its glyph. */
const PLAN_MARK = 80;
const PLAN_GLYPH = 36;

/** One thing the plan includes: a check and the words, as a bullet. */
function Feature(props: r<{ text: string }>) {
  const theme = useTheme();
  const android = theme.platform === "android";
  return (
    <View
      accessible
      accessibilityLabel={props.text}
      style={{
        flexDirection: "row",
        gap: theme.space.md,
        ...(android ? { alignItems: "center" as const } : {}),
      }}
    >
      <Icon
        name="check"
        size={android ? 24 : 20}
        color={android ? "primary" : "foreground"}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role="body">{props.text}</Text>
      </View>
    </View>
  );
}

/**
 * The store's price with its period, the largest words on the page (Android's
 * displaySmall; iOS's large title), or what to say while the store has none.
 */
function Price(props: r<{ price: string | null }>) {
  const theme = useTheme();
  if (props.price === null)
    return (
      <Text role="callout" color="mutedForeground" center>
        Price shown by the store
      </Text>
    );
  return (
    <Text role={theme.platform === "android" ? "display" : "largeTitle"} center>
      {props.price}
      <Text role="body" color="mutedForeground">
        {" / month"}
      </Text>
    </Text>
  );
}

/**
 * Android, in M3 Expressive: the plan's mark (its glyph in the 12-sided cookie
 * of a hero icon, in the primary colour, ui.md 1.10), its name in titleLarge,
 * the price in displaySmall as the largest text on the page, the Space it is
 * for, and what it includes as check-marked bullets on a card in the list
 * segments' colour (white on the grouped page) with a group's large corners.
 */
function AndroidHero(props: r<PlanHeroProps>) {
  const theme = useTheme();
  // The card takes the segments' colour of the page under it: white on the plan page's grouped look.
  const { segment } = useListSurface();
  const { offer } = props;
  return (
    <View style={{ paddingTop: theme.space.xxl, gap: theme.space.xxl }}>
      <View style={{ alignItems: "center", gap: theme.space.xs }}>
        <View style={{ marginBottom: theme.space.md }}>
          <ExpressiveShape
            shape={{ role: "hero" }}
            size={PLAN_MARK}
            fill={theme.tokens.primary}
          >
            <Icon
              name={PLAN_ICONS[offer.id]}
              size={PLAN_GLYPH}
              color="primaryForeground"
            />
          </ExpressiveShape>
        </View>
        <Text role="title" center header>
          {offer.name}
        </Text>
        <Price price={offer.price} />
        <Text role="callout" color="mutedForeground" center>
          {`For “${props.spaceName}”`}
        </Text>
      </View>
      <View
        style={{
          backgroundColor: segment,
          borderRadius: LIST.outer,
          padding: theme.space.lg,
          gap: theme.space.md,
        }}
      >
        <Text role="callout" strong color="mutedForeground" header>
          What’s included
        </Text>
        {offer.features.map((feature: string) => (
          <Feature key={feature} text={feature} />
        ))}
      </View>
    </View>
  );
}

/**
 * The top of the plan page (C137): the plan's icon above its name, the store's price as the largest words on the
 * page with its period, who it is for, and what it includes as a bulleted list. A price the store has not given yet
 * is said plainly, never guessed.
 */
export function PlanHero(props: r<PlanHeroProps>) {
  const theme = useTheme();
  const { offer } = props;
  if (theme.platform === "android") return <AndroidHero {...props} />;
  return (
    <View style={{ paddingVertical: theme.space.lg, gap: theme.space.xl }}>
      <View style={{ alignItems: "center", gap: theme.space.sm }}>
        <IconTile round icon={PLAN_ICONS[offer.id]} size={PLAN_ICON} />
        <Text role="title" center header>
          {offer.name}
        </Text>
        <Price price={offer.price} />
        <Text role="callout" color="mutedForeground" center>
          {`For “${props.spaceName}”`}
        </Text>
      </View>
      <View style={{ gap: theme.space.md }}>
        {offer.features.map((feature: string) => (
          <Feature key={feature} text={feature} />
        ))}
      </View>
    </View>
  );
}
