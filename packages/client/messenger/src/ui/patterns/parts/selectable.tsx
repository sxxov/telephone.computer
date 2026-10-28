import { View, useWindowDimensions } from "react-native";
import { Row } from "../../lists/Row";
import { Text } from "../../primitives/Text";
import { sectionMetrics } from "../../theme/rows";
import { HangingFade } from "./topFade";
import { useTheme } from "../../theme/useTheme";

/** "Select all chats": a choice of its own, which can cover more than the rows loaded (chats linked later). */
export type SelectAll = {
  label: string;
  /** What it means, under the label: "Includes chats you link later". */
  caption?: string;
  selected: boolean;
  onChange: (selected: boolean) => void;
};

/**
 * A group's header in the list (a letter), in the section header's style and
 * place, on the page's colour, so Android's sticky letters cover the rows
 * that scroll under them.
 */
export function GroupHeader(props: r<{ title: string }>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const metrics = sectionMetrics(theme, width);
  return (
    <View
      style={{
        paddingTop: metrics.above,
        paddingBottom: metrics.headerBelow,
        paddingHorizontal: metrics.textInset,
        backgroundColor: theme.color.surface.screen.base,
      }}
    >
      <Text
        textStyle="sectionHeader"
        tone={theme.platform === "ios" ? "default" : "secondary"}
        heading
      >
        {props.title}
      </Text>
      {theme.platform === "android" ? <HangingFade /> : null}
    </View>
  );
}

/** Select All as a group of its own above the list: a multiple choice row with its meaning under the label. */
export function SelectAllRow(props: r<SelectAll>) {
  const theme = useTheme();
  return (
    <View style={{ paddingTop: theme.layout.item }}>
      <Row
        density="setting"
        title={props.label}
        {...(props.caption === undefined ? {} : { subtitle: props.caption })}
        lines={2}
        selection={{ kind: "multi", selected: props.selected }}
        segment={{ index: 0, count: 1 }}
        onPress={() => props.onChange(!props.selected)}
      />
    </View>
  );
}
