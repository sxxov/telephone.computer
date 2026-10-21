import { View } from "react-native";
import type { IconName } from "../icons";
import { IconTile } from "../identity/IconTile";
import { SelectionMark } from "../lists/SelectionMark";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import { PATTERN_ROLES } from "../theme/patterns";
import { useTheme } from "../theme/useTheme";
import { BulletList } from "./BulletList";

export type ChoiceCardProps = {
  title: string;
  icon?: IconName;
  /** The price as the store words it: "RM 9.90 a month". */
  price?: string;
  bullets?: readonly string[];
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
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
      <SelectionMark
        kind="single"
        selected={props.selected}
        {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      />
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
 */
export function ChoiceCard(props: r<ChoiceCardProps>) {
  const theme = useTheme();
  return (
    <Touchable
      onPress={props.onPress}
      accessibilityRole="radio"
      checked={props.selected}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      accessibilityLabel={
        props.price === undefined
          ? props.title
          : `${props.title}, ${props.price}`
      }
    >
      {/* The ring is the accent behind the card, showing round its edge; a border is never drawn (§0 R-9). */}
      <View
        style={{
          borderRadius: theme.radius.card,
          padding: PATTERN_ROLES.choiceRing,
          backgroundColor: props.selected
            ? theme.color.accent.fill
            : "transparent",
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
            {props.bullets === undefined ||
            props.bullets.length === 0 ? null : (
              <BulletList items={props.bullets} />
            )}
          </View>
        </Surface>
      </View>
    </Touchable>
  );
}
