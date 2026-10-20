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

/**
 * A group of virtualised rows under a title, with the look `FormSection`
 * has on each platform: the header in sentence case (Headline in the label
 * colour on iOS, M3's titleSmall in onSurfaceVariant on Android) lined up
 * with the rows' text, the rows as the group's segments (each row learns its
 * place from the section), and the footer in Caption under the group.
 */
export function ListSection(props: r<ListSectionProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const metrics = sectionMetrics(theme, width);
  const rows = Children.toArray(props.children);
  return (
    <View style={{ marginTop: metrics.above }}>
      {props.title === undefined ? null : (
        <View
          style={{
            paddingHorizontal: metrics.textInset,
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
      )}
      {rows.map((row: r<ReactNode>, index: number) => (
        <SegmentContext
          key={isValidElement(row) && row.key !== null ? row.key : index}
          value={{ index, count: rows.length }}
        >
          {row}
        </SegmentContext>
      ))}
      {props.footer === undefined ? null : (
        <View
          style={{
            paddingHorizontal: metrics.textInset,
            paddingTop: metrics.footerAbove,
          }}
        >
          <Text textStyle="caption" tone="secondary">
            {props.footer}
          </Text>
        </View>
      )}
    </View>
  );
}
