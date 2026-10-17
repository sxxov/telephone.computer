import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { RepliedRow } from "../replied";
import { QuoteFrame } from "./BubbleParts";

/**
 * "Daniel already replied", with the reply as a one-line quote under it: the
 * real reply (an explicit reply link from the connector) that the inline card
 * and the reply sheet show before any suggestion.
 */
export function RepliedQuote(props: r<{ replied: RepliedRow }>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space.xs }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="reply" size={16} color="primary" />
        <View style={{ flexShrink: 1 }}>
          <Text role="callout" strong numberOfLines={1}>
            {`${props.replied.name} already replied`}
          </Text>
        </View>
      </View>
      <QuoteFrame>
        <Text role="caption" color="accentForeground" numberOfLines={1}>
          {props.replied.text}
        </Text>
      </QuoteFrame>
    </View>
  );
}
