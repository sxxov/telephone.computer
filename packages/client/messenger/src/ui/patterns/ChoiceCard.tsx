import { View, useWindowDimensions } from "react-native";
import { Button } from "../controls/Button";
import { Reveal } from "../feedback/Reveal";
import { Skeleton } from "../feedback/Skeleton";
import type { IconName } from "../icons";
import { IconTile } from "../identity/IconTile";
import { SelectionMark } from "../lists/SelectionMark";
import { usePadding } from "../primitives/layout";
import {
  resolveSurface,
  SurfaceContext,
  useSurface,
} from "../primitives/surfaceContext";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import type { Action } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { tieWords } from "../../lib/tie";
import { BulletList } from "./BulletList";
import { CHOICE_WORDS } from "./copy";
import { FirstLine } from "./parts/firstLine";

export type ChoiceCardProps = {
  title: string;
  icon?: IconName;
  /** The price as the store words it: "RM 9.90 a month". */
  price?: string;
  /**
   * The store has not answered yet (OWN-6, T13): the price's line is a
   * placeholder of the heading style, one line high, where the words will be, so
   * the card is the size it will have and nothing moves when the price arrives.
   */
  priceLoading?: boolean;
  bullets?: readonly string[];
  /**
   * The card is one choice among others: chosen or not, with its radio.
   * Without `onPress` it is the one plan a page sums up (Your Space's plan):
   * the same card, with no radio.
   */
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  /** The plan the Space is on now: "Current plan" at the card's end, in the radio's place on a summary card. */
  current?: boolean;
  /** A summary card's own action, under what it includes: "Upgrade to Team" on a Space's Plans page. */
  action?: Action;
  /**
   * The action's state is still being read (C146): the button is drawn at its own frame, glass on iOS and tonal on Android,
   * with its label a shimmering slot of ink, and takes no press; its words replace the ink in place. Needs `action`.
   */
  actionPending?: boolean;
};

/** Whether the card has a leading column: its glyph, or the checks of what it includes. */
function hasColumn(props: r<ChoiceCardProps>): boolean {
  return (
    props.icon !== undefined ||
    (props.bullets !== undefined && props.bullets.length > 0)
  );
}

/** A price this short is one phrase ("RM 39.90 a month"); a longer text ("Price shown by the store") may wrap as words do. */
const PRICE_PHRASE_MAX = 20;

/** "Current plan", the plan the Space is on now. */
function Current() {
  return (
    <Text textStyle="supporting" tone="secondary">
      {CHOICE_WORDS.current}
    </Text>
  );
}

/** The price's line: the store's words, or while it has not answered a placeholder the same height, "RM 39.90 a month" wide. */
function PriceLine(props: r<ChoiceCardProps>) {
  const words =
    props.price === undefined ? null : (
      <Text textStyle="heading">
        {props.price.length <= PRICE_PHRASE_MAX
          ? tieWords(props.price)
          : props.price}
      </Text>
    );
  // A card that waits on its price (`priceLoading` given) reveals it in place, a fade of the kit's 200 ms (T13).
  if (props.priceLoading === undefined) return words;
  return (
    <Reveal
      ready={props.priceLoading !== true && words !== null}
      skeleton={<Skeleton.Line textStyle="heading" seed={2} />}
    >
      {words}
    </Reveal>
  );
}

/** What ends the card's top line when it is a choice: its radio (a single choice, §0 R-5). */
function End(props: r<ChoiceCardProps>) {
  if (props.onPress === undefined) return null;
  return (
    <View style={{ alignSelf: "center" }}>
      <SelectionMark
        kind="single"
        accent
        selected={props.selected === true}
        {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      />
    </View>
  );
}

/** The card's glyph, in its leading column: on iOS the bare symbol on the first line's centre, on Android the tile centred on the name and price. */
function Glyph(props: r<{ icon: IconName }>) {
  const theme = useTheme();
  // Beside the plan's semibold name, so the glyph takes the step above its row weight (AD3-1); the plans' three glyphs share one ink height (AD4-5).
  const tile = <IconTile icon={props.icon} size="row" strong matched />;
  return theme.platform === "ios" ? (
    <FirstLine textStyle="rowTitle">{tile}</FirstLine>
  ) : (
    tile
  );
}

/**
 * The card's top line: its glyph in the leading column, its name over its
 * price on the content edge, and its radio. The price is the line the eye
 * takes after the name (AD0-70): the heading style in the label colour.
 * "Current plan" on a summary card is the name's own status: it ends the
 * name's line on its first baseline and never takes the price's width
 * (AD3-8); from the large-text threshold it moves under the price, and the
 * price keeps its words together, so neither is squeezed or broken
 * mid-phrase (AD1-9).
 */
function Heading(props: r<ChoiceCardProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const status = props.onPress === undefined && props.current === true;
  const below = status && fontScale >= theme.layout.largeTextFrom;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: theme.platform === "ios" ? "flex-start" : "center",
        gap: theme.layout.rowLeadingGap,
      }}
    >
      {hasColumn(props) ? (
        <View style={{ width: theme.size.tile.row, alignItems: "center" }}>
          {props.icon === undefined ? null : <Glyph icon={props.icon} />}
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: theme.spacing[0.5] }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "baseline",
            gap: theme.spacing[2],
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text textStyle="rowTitle" strong>
              {props.title}
            </Text>
          </View>
          {status && !below ? <Current /> : null}
        </View>
        <PriceLine {...props} />
        {below ? <Current /> : null}
      </View>
      <End {...props} />
    </View>
  );
}

/** The summary card's own action, a quiet button at the card's start. */
function CardAction(props: r<Action & { pending: boolean }>) {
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
        pending={props.pending}
        {...(props.accessibilityLabel === undefined
          ? {}
          : { accessibilityLabel: props.accessibilityLabel })}
      />
    </View>
  );
}

/**
 * The card itself: the heading over what it includes, on a raised surface in
 * the page's margins. It is raised in both looks on both platforms (T14): it
 * stands on a grouped page, whose tone is the page's, so the raised step is
 * lighter than what holds it in light and in dark. A choice card on the plain
 * page would follow the ladder to the inset grey, which flips direction between
 * the looks, so the page that hosts one takes the grouped tone (the plan
 * screens' flow page and form, the catalogue's `grouped` frame). The chosen card
 * is marked by its radio in the accent and by nothing else: no ring, and never a
 * darker fill, which reads as sunk in light (C147-2). A disabled card keeps the
 * raised fill; its words and marks take the disabled label colour, so it is
 * quieter than the others, never heavier.
 */
function Card(props: r<ChoiceCardProps>) {
  const theme = useTheme();
  const raised = resolveSurface(theme, useSurface(theme), "raised", undefined);
  const padding = usePadding({ horizontal: "screenMargin" });
  const column = hasColumn(props);
  return (
    <SurfaceContext value={raised}>
      <View
        style={[
          {
            borderRadius: theme.radius.card,
            overflow: "hidden",
            backgroundColor: raised.fill,
            paddingVertical: theme.spacing[4],
            gap: theme.spacing[3],
          },
          padding,
        ]}
      >
        <Heading {...props} />
        {props.bullets === undefined || props.bullets.length === 0 ? null : (
          <BulletList items={props.bullets} inColumn={column} />
        )}
        {props.action === undefined ? null : (
          // On the content edge, after an empty leading column.
          <View
            style={{ flexDirection: "row", gap: theme.layout.rowLeadingGap }}
          >
            {column ? <View style={{ width: theme.size.tile.row }} /> : null}
            <CardAction
              {...props.action}
              pending={props.actionPending === true}
            />
          </View>
        )}
      </View>
    </SurfaceContext>
  );
}

/**
 * A choice drawn as a card, a plan to pick (R3-55), the same structure on
 * both platforms (§0 R-12, R3-50): on a raised card in the page's margins,
 * its glyph, its name in the row title's strong weight over its price in the
 * heading style, its radio at the end (a single choice, §0 R-5), and what it
 * includes as a checked list under them, so name, price and features read in
 * that order (R3-56, AD0-70). Glyph and checks share one column, name, price
 * and every point's words the next (AD0-36). The chosen card is told by its
 * radio in the accent alone (C147-2). The whole card is the radio to a screen reader.
 * Without `onPress` it sums up the one plan a page is about, with no radio,
 * and may carry an action of its own (a Space's Plans page: Upgrade).
 */
export function ChoiceCard(props: r<ChoiceCardProps>) {
  const label =
    props.price === undefined || props.priceLoading === true
      ? props.title
      : `${props.title}, ${props.price}`;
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
