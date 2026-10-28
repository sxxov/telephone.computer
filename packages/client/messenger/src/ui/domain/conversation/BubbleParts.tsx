import type { ReactNode } from "react";
import { View } from "react-native";
import { labelMain } from "../../../lib/names";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import type { BubbleName, BubbleView, Quote } from "./bubbleTypes";

const { bubble } = CONVERSATION;

/** The sender's name above a bubble, in the secondary label (avatars are neutral, C135); a note such as "~Ben" is lighter. */
export function NameLine(props: r<{ name: BubbleName }>) {
  const { name } = props;
  if (name.pending === true)
    return (
      <Shimmer>
        <Skeleton.Line textStyle="caption" width={bubble.namePending} />
      </Shimmer>
    );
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
 * A quote's frame: a bar in the secondary label (ui.md 3.2; the accent's
 * near-black bar was the heaviest mark in its group, AD0-50) and a quiet fill
 * around its lines. A reply's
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
        borderRadius: CONVERSATION.quote.corner,
      }}
    >
      <View
        style={{
          width: CONVERSATION.quote.bar,
          backgroundColor: theme.color.text.secondary,
        }}
      />
      <View
        style={{
          flex: 1,
          paddingHorizontal: theme.spacing[2],
          paddingVertical: theme.spacing[1],
          // A quote sits one step above the bubble it is in: the reply step (OWN-4).
          backgroundColor: theme.color.surface.conversation.reply,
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
  if (quote.kind === "pending")
    return (
      <QuoteFrame>
        <Shimmer>
          <Skeleton.Line textStyle="caption" width={bubble.namePending} />
          <Skeleton.Line textStyle="caption" />
        </Shimmer>
      </QuoteFrame>
    );
  return (
    <QuoteFrame>
      {quote.kind === "quote" ? (
        <>
          {quote.sender === null ? (
            <Shimmer>
              <Skeleton.Line textStyle="caption" width={bubble.namePending} />
            </Shimmer>
          ) : (
            <Text textStyle="caption" strong lines={1}>
              {quote.sender}
            </Text>
          )}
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

/**
 * A deleted message's notice (AD0-48): a system state, not the person's
 * words, so it is set apart as WhatsApp and Messages do, in the secondary
 * label with the platform's "removed" mark at the words' size.
 */
export function RemovedNotice(props: r<{ text: string; mine: boolean }>) {
  const theme = useTheme();
  // The secondary label does not read on the person's own fill: their notice takes its text colour.
  const tone = props.mine ? "onMine" : "secondary";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: theme.spacing[1],
      }}
    >
      {/* The mark sits on the first line, not between two (AD0-95). */}
      <View
        style={{
          minHeight: theme.textStyle.body.rn.lineHeight,
          justifyContent: "center",
        }}
      >
        <Icon name="removed" size="body" tone={tone} />
      </View>
      <View style={{ flexShrink: 1 }}>
        <Text textStyle="body" tone={tone}>
          {props.text}
        </Text>
      </View>
    </View>
  );
}

/** The time at a bubble's bottom-right, with the user's own message's mark beside it. */
export function Meta(props: r<{ view: BubbleView }>) {
  const { view } = props;
  const tone = view.mine ? "onMine" : "secondary";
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
        // The mark is the time's size: 1em of the time's style.
        <Icon
          name={view.status === "sent" ? "check" : "clock"}
          size="micro"
          tone={view.mine ? "onMine" : "secondary"}
        />
      )}
    </View>
  );
}
