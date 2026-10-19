import { View } from "react-native";
import { Icon } from "../../../../ui/components/Icon";
import { IconTile } from "../../../../ui/components/IconTile";
import { Text } from "../../../../ui/components/Text";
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

/** One thing the plan includes: a check and the words, as a bullet. */
function Feature(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={props.text}
      style={{ flexDirection: "row", gap: theme.space.md }}
    >
      <Icon name="check" size={20} color="foreground" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role="body">{props.text}</Text>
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
  return (
    <View style={{ paddingVertical: theme.space.lg, gap: theme.space.xl }}>
      <View style={{ alignItems: "center", gap: theme.space.sm }}>
        <IconTile round icon={PLAN_ICONS[offer.id]} size={PLAN_ICON} />
        <Text role="title" center header>
          {offer.name}
        </Text>
        {offer.price === null ? (
          <Text role="callout" color="mutedForeground" center>
            Price shown by the store
          </Text>
        ) : (
          <Text role="largeTitle" center>
            {offer.price}
            <Text role="body" color="mutedForeground">
              {" / month"}
            </Text>
          </Text>
        )}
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
