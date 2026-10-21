import { View } from "react-native";
import { Button } from "../controls/Button";
import type { IconName } from "../icons";
import { IconTile } from "../identity/IconTile";
import { SelectionMark } from "../lists/SelectionMark";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import type { Action } from "../primitives/vocabulary";
import { PATTERN_ROLES } from "../theme/patterns";
import { useTheme } from "../theme/useTheme";
import { BulletList } from "./BulletList";

export type ChoiceCardProps = {
  title: string;
  icon?: IconName;
  /** The price as the store words it: "RM 9.90 a month". */
  price?: string;
  bullets?: readonly string[];
  /**
   * The card is one choice among others: chosen or not, with its radio.
   * Without `onPress` it is the one plan a page sums up (Your Space's plan):
   * the same card, with no radio and no ring.
   */
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  /** A summary card's own action, under what it includes: "Upgrade to Team" on a Space's Plans page. */
  action?: Action;
};

/** The card's top line: its glyph, its name over its price, and its radio. */
function Heading(props: r<ChoiceCardProps>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.layout.rowLeadingGap,
      }}
    >
      {props.icon === undefined ? null : (
        <IconTile icon={props.icon} size="row" />
      )}
      <View style={{ flex: 1, minWidth: 0, gap: theme.spacing[0.5] }}>
        <Text textStyle="rowTitle" strong>
          {props.title}
        </Text>
        {props.price === undefined ? null : (
          <Text textStyle="body" tone="secondary">
            {props.price}
          </Text>
        )}
      </View>
      {props.onPress === undefined ? null : (
        <SelectionMark
          kind="single"
          selected={props.selected === true}
          {...(props.disabled === undefined
            ? {}
            : { disabled: props.disabled })}
        />
      )}
    </View>
  );
}

/** The summary card's own action, a quiet button at the card's start. */
function CardAction(props: r<Action>) {
  return (
    <View style={{ alignItems: "flex-start" }}>
      <Button
        label={props.label}
        onPress={props.onPress}
        emphasis="secondary"
        size="small"
        {...(props.icon === undefined ? {} : { icon: props.icon })}
        {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
        {...(props.busy === undefined ? {} : { busy: props.busy })}
        {...(props.accessibilityLabel === undefined
          ? {}
          : { accessibilityLabel: props.accessibilityLabel })}
      />
    </View>
  );
}

/** The card itself: the heading over what it includes, on a raised surface inside its ring. */
function Card(props: r<ChoiceCardProps>) {
  const theme = useTheme();
  return (
    // The ring is the accent behind the card, showing round its edge; a border is never drawn (§0 R-9).
    <View
      style={{
        borderRadius: theme.radius.card,
        padding: PATTERN_ROLES.choiceRing,
        backgroundColor:
          props.selected === true ? theme.color.accent.fill : "transparent",
      }}
    >
      <Surface level="raised" padding={{ horizontal: "screenMargin" }}>
        <View
          style={{
            paddingVertical: theme.spacing[4],
            gap: theme.spacing[3],
          }}
        >
          <Heading {...props} />
          {props.bullets === undefined || props.bullets.length === 0 ? null : (
            <BulletList items={props.bullets} />
          )}
          {props.action === undefined ? null : <CardAction {...props.action} />}
        </View>
      </Surface>
    </View>
  );
}

/**
 * A choice drawn as a card, a plan to pick (R3-55), the same structure on
 * both platforms (§0 R-12, R3-50): on a raised card, its glyph, its name in
 * the row title's strong weight over its price, its radio at the end (a
 * single choice, §0 R-5), and what it includes as a checked list under them,
 * so name, price and features read in that order (R3-56). The chosen card
 * has the accent ring. The whole card is the radio to a screen reader.
 * Without `onPress` it sums up the one plan a page is about, with no radio,
 * and may carry an action of its own (a Space's Plans page: Upgrade).
 */
export function ChoiceCard(props: r<ChoiceCardProps>) {
  const label =
    props.price === undefined ? props.title : `${props.title}, ${props.price}`;
  if (props.onPress === undefined)
    return props.action === undefined ? (
      <View accessible accessibilityLabel={label}>
        <Card {...props} />
      </View>
    ) : (
      // Its button is reached on its own, so the card is not one element.
      <Card {...props} />
    );
  return (
    <Touchable
      onPress={props.onPress}
      accessibilityRole="radio"
      checked={props.selected === true}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      accessibilityLabel={label}
    >
      <Card {...props} />
    </Touchable>
  );
}
