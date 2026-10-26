import { View } from "react-native";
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
 * group and the reply sheet show before any suggestion.
 */
export function RepliedQuote(props: r<RepliedQuoteProps>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.spacing[1] }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[2],
        }}
      >
        <Icon name="reply" size="supporting" tone="accent" />
        <View style={{ flexShrink: 1 }}>
          <Text textStyle="supporting" strong lines={1}>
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
