import type { ReactNode } from "react";
import { View } from "react-native";
import { labelMain } from "../../../lib/names";
import { Icon } from "../../components/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import type { BubbleName, BubbleView, Quote } from "./bubbleTypes";

const { bubble } = CONVERSATION;

/** The sender's name above a bubble, in the secondary label (avatars are neutral, C135); a note such as "~Ben" is lighter. */
export function NameLine(props: r<{ name: BubbleName }>) {
  const { name } = props;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: bubble.nameGap,
      }}
    >
      <View style={{ flexShrink: 1 }}>
        <Text textStyle="caption" strong tone="secondary" lines={1}>
          {labelMain({ text: name.text, note: name.note })}
        </Text>
      </View>
      {name.note !== null && (
        <Text textStyle="caption" tone="secondary" lines={1}>
          {name.note}
        </Text>
      )}
    </View>
  );
}

/**
 * A quote's frame: an accent bar and a quiet fill around its lines. A reply's
 * quote in the timeline and the real reply in the reply sheet are both drawn
 * in it. The text in it is the label colour on the fill, never secondary text
 * (contrast).
 */
export function QuoteFrame(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        overflow: "hidden",
        borderRadius: theme.radius.bubbleTight + CONVERSATION.quote.cornerOver,
      }}
    >
      <View
        style={{
          width: CONVERSATION.quote.bar,
          backgroundColor: theme.color.accent.fill,
        }}
      />
      <View
        style={{
          flex: 1,
          paddingHorizontal: theme.space.sm,
          paddingVertical: theme.space.xs,
          backgroundColor: theme.color.surface.screen.inset,
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

/** What a quote of a message out of reach says. */
const EARLIER = "Reply to an earlier message";

/** A reply's quote: its sender and a line of what they said, in the quote frame. */
export function QuoteBox(props: r<{ quote: Quote }>) {
  const { quote } = props;
  return (
    <QuoteFrame>
      {quote.kind === "quote" ? (
        <>
          <Text textStyle="caption" strong lines={1}>
            {quote.sender}
          </Text>
          <Text textStyle="caption" lines={1}>
            {quote.text}
          </Text>
        </>
      ) : (
        <Text textStyle="caption" lines={1}>
          {EARLIER}
        </Text>
      )}
    </QuoteFrame>
  );
}

/** The time at a bubble's bottom-right, with the user's own message's mark beside it. */
export function Meta(props: r<{ view: BubbleView }>) {
  const { view } = props;
  const tone = view.mine ? "onAccent" : "secondary";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: bubble.metaGap,
        paddingBottom: bubble.metaPadBottom,
      }}
    >
      <Text textStyle="micro" tone={tone}>
        {view.edited ? `edited ${view.time}` : view.time}
      </Text>
      {view.status !== null && (
        // The mark is the time's size: a 12 pt glyph, below the icon roles.
        <Icon
          name={view.status === "sent" ? "check" : "clock"}
          size={bubble.mark}
          color={view.mine ? "bubbleOutForeground" : "mutedForeground"}
        />
      )}
    </View>
  );
}
