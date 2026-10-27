import { useWindowDimensions, View } from "react-native";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { QuoteFrame } from "./BubbleParts";

export type RepliedQuoteProps = {
  /** Who replied: "Daniel". */
  name: string;
  /** A line of their reply. */
  text: string;
};

/**
 * "Daniel already replied", with the reply as a one-line quote under it: the
 * real reply (an explicit reply link from the connector) that the inline
 * group and the reply sheet show before any suggestion. The header is the
 * state the row exists to tell, so it never loses its verb: at the largest
 * text it takes a second line, with the mark on the first.
 */
export function RepliedQuote(props: r<RepliedQuoteProps>) {
  const theme = useTheme();
  // The first line is as tall as the text style says, times the text size the person set: the mark is centred on it.
  const { fontScale } = useWindowDimensions();
  return (
    <View style={{ gap: theme.spacing[1] }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: theme.spacing[2],
        }}
      >
        <View
          style={{
            minHeight: theme.textStyle.supporting.rn.lineHeight * fontScale,
            justifyContent: "center",
          }}
        >
          <Icon name="reply" size="supporting" tone="accent" />
        </View>
        <View style={{ flexShrink: 1 }}>
          <Text textStyle="supporting" strong lines={2}>
            {`${props.name} already replied`}
          </Text>
        </View>
      </View>
      <QuoteFrame>
        <Text textStyle="caption" lines={1}>
          {props.text}
        </Text>
      </QuoteFrame>
    </View>
  );
}
