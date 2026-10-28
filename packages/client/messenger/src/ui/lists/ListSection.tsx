import { Children, isValidElement, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { Text } from "../primitives/Text";
import { sectionMetrics } from "../theme/rows";
import { useTheme } from "../theme/useTheme";
import { SegmentContext } from "./segment";

export type ListSectionProps = {
  title?: string;
  /** A note under the group. */
  footer?: string;
  /** Its `Row`s. */
  children: ReactNode;
};

export type ListHeaderProps = {
  title: string;
  /** The list's first item: no group's space above it. */
  first?: boolean;
  /**
   * The header of a page of plain blocks (a first-run page's list of points), not of a group of cards: its words start
   * at the page's margin, where the blocks start, not at the text of rows inside cards.
   */
  flush?: boolean;
};

export type ListFooterProps = {
  /** The note under a group. */
  text: string;
};

/** The header's words: Headline in the label colour on iOS, M3's titleSmall in onSurfaceVariant on Android. */
function HeaderWords(props: r<{ title: string; flush?: boolean }>) {
  const theme = useTheme();
  const metrics = sectionMetrics(theme, useWindowDimensions().width);
  return (
    <View
      style={{
        paddingHorizontal: props.flush === true ? 0 : metrics.textInset,
        paddingBottom: metrics.headerBelow,
      }}
    >
      <Text
        textStyle="sectionHeader"
        tone={theme.platform === "ios" ? "default" : "secondary"}
        heading
      >
        {props.title}
      </Text>
    </View>
  );
}

/**
 * A group's header on its own, for a virtualised list that draws its groups
 * row by row (`GroupedList`): `ListSection`'s header, with a group's space
 * above it (none for the list's first item).
 */
export function ListHeader(props: r<ListHeaderProps>) {
  const metrics = sectionMetrics(useTheme(), useWindowDimensions().width);
  return (
    <View style={{ marginTop: props.first === true ? 0 : metrics.above }}>
      <HeaderWords
        title={props.title}
        {...(props.flush === true ? { flush: true } : {})}
      />
    </View>
  );
}

/** The note under a group, in Caption, lined up with the rows' text: `ListSection`'s footer on its own. */
export function ListFooter(props: r<ListFooterProps>) {
  const metrics = sectionMetrics(useTheme(), useWindowDimensions().width);
  return (
    <View
      style={{
        paddingHorizontal: metrics.textInset,
        paddingTop: metrics.footerAbove,
      }}
    >
      <Text textStyle="caption" tone="secondary">
        {props.text}
      </Text>
    </View>
  );
}

/**
 * A group of virtualised rows under a title, with the look `FormSection`
 * has on each platform: the header in sentence case (Headline in the label
 * colour on iOS, M3's titleSmall in onSurfaceVariant on Android) lined up
 * with the rows' text, the rows as the group's segments (each row learns its
 * place from the section), and the footer in Caption under the group.
 */
export function ListSection(props: r<ListSectionProps>) {
  const metrics = sectionMetrics(useTheme(), useWindowDimensions().width);
  const rows = Children.toArray(props.children);
  return (
    <View style={{ marginTop: metrics.above }}>
      {props.title === undefined ? null : <HeaderWords title={props.title} />}
      {rows.map((row: r<ReactNode>, index: number) => (
        <SegmentContext
          key={isValidElement(row) && row.key !== null ? row.key : index}
          value={{ index, count: rows.length }}
        >
          {row}
        </SegmentContext>
      ))}
      {props.footer === undefined ? null : <ListFooter text={props.footer} />}
    </View>
  );
}
