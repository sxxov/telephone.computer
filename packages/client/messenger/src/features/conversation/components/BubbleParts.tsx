import type { ReactNode } from "react";
import { View } from "react-native";
import { labelMain } from "../../../lib/names";
import { Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { BubbleName, BubbleView, Quote } from "../bubble-view";

/** The sender's name above a bubble, in the secondary label (avatars are neutral, C135); a note such as "~Ben" is lighter. */
export function NameLine(props: r<{ name: BubbleName }>) {
  const { name } = props;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <View style={{ flexShrink: 1 }}>
        <Text role="caption" strong color="mutedForeground" numberOfLines={1}>
          {labelMain({ text: name.text, note: name.note })}
        </Text>
      </View>
      {name.note !== null && (
        <Text role="caption" color="mutedForeground" numberOfLines={1}>
          {name.note}
        </Text>
      )}
    </View>
  );
}

/**
 * A quote's frame: a 3 pt accent bar and a tint box around its lines. A reply's
 * quote in the timeline and the real reply in the reply sheet are both drawn in
 * it. The text in it is the label colour on the tint, never secondary text
 * (contrast).
 */
export function QuoteFrame(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        overflow: "hidden",
        borderRadius: theme.radius.bubbleTight + 2,
      }}
    >
      <View style={{ width: 3, backgroundColor: theme.tokens.primary }} />
      <View
        style={{
          flex: 1,
          paddingHorizontal: theme.space.sm,
          paddingVertical: theme.space.xs,
          backgroundColor: theme.tokens.accent,
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

/** A reply's quote: its sender and a line of what they said, in the quote frame. */
export function QuoteBox(props: r<{ quote: Quote }>) {
  const { quote } = props;
  return (
    <QuoteFrame>
      {quote.kind === "quote" ? (
        <>
          <Text role="caption" strong color="primary" numberOfLines={1}>
            {quote.sender}
          </Text>
          <Text role="caption" color="accentForeground" numberOfLines={1}>
            {quote.text}
          </Text>
        </>
      ) : (
        <Text role="caption" color="accentForeground" numberOfLines={1}>
          Reply to an earlier message
        </Text>
      )}
    </QuoteFrame>
  );
}

/** The time at a bubble's bottom-right, with the user's own message's mark beside it. */
export function Meta(props: r<{ view: BubbleView }>) {
  const { view } = props;
  const color = view.mine ? "bubbleOutForeground" : "mutedForeground";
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
