import { View } from "react-native";
import { tintFor } from "../../../ui/components/Avatar";
import { Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { BubbleName, BubbleView, Quote } from "../bubble-view";
import { labelMain } from "../senders";

/** The sender's name above a bubble, in the colour of their avatar; a note such as "~Ben" is lighter. */
export function NameLine(props: r<{ name: BubbleName }>) {
  const theme = useTheme();
  const { name } = props;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <View style={{ flexShrink: 1 }}>
        <Text
          role="caption"
          strong
          tint={tintFor(theme, name.seed)?.text}
          numberOfLines={1}
        >
          {labelMain({ text: name.text, note: name.note })}
        </Text>
      </View>
      {name.note !== null && (
        <Text role="caption" color="labelSecondary" numberOfLines={1}>
          {name.note}
        </Text>
      )}
    </View>
  );
}

/**
 * A reply's quote: a 3 pt accent bar and a tint box with the quoted sender
 * and a line of what they said. The quote is the label colour on the tint,
 * never secondary text (contrast).
 */
export function QuoteBox(props: r<{ quote: Quote }>) {
  const theme = useTheme();
  const { quote } = props;
  return (
    <View
      style={{
        flexDirection: "row",
        overflow: "hidden",
        borderRadius: theme.radius.bubbleTight + 2,
      }}
    >
      <View style={{ width: 3, backgroundColor: theme.colors.tint }} />
      <View
        style={{
          flex: 1,
          paddingHorizontal: theme.space.sm,
          paddingVertical: theme.space.xs,
          backgroundColor: theme.colors.tintContainer,
        }}
      >
        {quote.kind === "quote" ? (
          <>
            <Text role="caption" strong color="tint" numberOfLines={1}>
              {quote.sender}
            </Text>
            <Text role="caption" color="onTintContainer" numberOfLines={1}>
              {quote.text}
            </Text>
          </>
        ) : (
          <Text role="caption" color="onTintContainer" numberOfLines={1}>
            Reply to an earlier message
          </Text>
        )}
      </View>
    </View>
  );
}

/** The time at a bubble's bottom-right, with the user's own message's mark beside it. */
export function Meta(props: r<{ view: BubbleView }>) {
  const { view } = props;
  const color = view.mine ? "onBubbleOut" : "labelSecondary";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        paddingBottom: 2,
      }}
    >
      <Text role="micro" color={color}>
        {view.edited ? `edited ${view.time}` : view.time}
      </Text>
      {view.status !== null && (
        <Icon
          name={view.status === "sent" ? "check" : "clock"}
          size={12}
          color={color}
        />
      )}
    </View>
  );
}
