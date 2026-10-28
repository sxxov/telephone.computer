import { useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";
import type { ReactionCount } from "../../domain/conversation";
import { SurfaceContext } from "../../primitives/surfaceContext";
import { pageSurface } from "../../screens/surfaces";
import { useTheme } from "../../theme/useTheme";
import {
  Bubble,
  ComposerDock,
  ConversationFrame,
  FloatingLayer,
  InlineSuggestions,
  MessageRow,
  RepliedQuote,
  ReplyStrip,
  SendAttachment,
  SendRow,
  Sparkle,
  SwipeToReply,
  Text,
  Timeline,
  type BubbleView,
  type TimelineAnchor,
  type TimelineEntry,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";
import { sampleClock, sampleRelativeDay } from "../sampleTime";

/**
 * The conversation's page tone under a page's variants: a bubble and the
 * inline group are raised, lighter than the page (§0 R-1), so on the
 * catalogue's white page they would not show as they do in a chat.
 */
export function OnConversation(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <SurfaceContext value={pageSurface(theme, "page")}>
      <View
        style={{
          padding: theme.spacing[3],
          borderRadius: theme.radius.card,
          backgroundColor: theme.color.surface.conversation.canvas,
        }}
      >
        {props.children}
      </View>
    </SurfaceContext>
  );
}

/** A bubble's corners: the outside 18, the tail 6. */
const IN = { topLeft: 18, topRight: 18, bottomRight: 18, bottomLeft: 6 };
const OUT = { topLeft: 18, topRight: 18, bottomRight: 6, bottomLeft: 18 };
/** A run of two: tight where they touch, and the last carries the tail. */
const FIRST_IN = IN;
const LAST_IN = { topLeft: 6, topRight: 18, bottomRight: 18, bottomLeft: 6 };

/** When the sample messages were sent, as the phone writes a time. */
const SENT = sampleClock(8, 44);

function view(overrides: r<Partial<BubbleView>>): BubbleView {
  return {
    mine: false,
    corners: IN,
    name: null,
    quote: null,
    text: "Lunch at 12, bring the durian",
    removed: false,
    time: SENT,
    sentAt: 0,
    edited: false,
    status: null,
    photo: false,
    label: `Lunch at 12, bring the durian, ${SENT}`,
    ...overrides,
  };
}

/** The words of a sample bubble, as the conversation draws them. */
function words(text: string, tone: "default" | "onMine" | "secondary") {
  return () => (
    <Text textStyle="body" tone={tone}>
      {text}
    </Text>
  );
}

const BUBBLES: readonly { name: string; view: BubbleView; sparkle?: number }[] =
  [
    { name: "Incoming: raised, lighter than the page", view: view({}) },
    {
      name: "A short message with a memory: the sparkle stands in the corner over the time's column, above the time",
      view: view({ text: "Okay" }),
      sparkle: 1,
    },
    {
      name: "A long message with two memories: the same corner, and the words keep the lines they have without them (V9)",
      view: view({
        text: "Can someone pick up Ah Ma from the clinic at 11? I am stuck in a meeting until twelve, sorry",
      }),
      sparkle: 2,
    },
    {
      name: "In a group, with its name, a quote and two memories",
      view: view({
        name: { text: "Wei Jie", note: null },
        quote: { kind: "quote", sender: "Mum", text: "Who can pick up Ah Ma?" },
        text: "Can someone pick up Ah Ma from the clinic at 11?",
      }),
      sparkle: 2,
    },
    {
      name: "A reply whose quoted message is still being read: two placeholder lines in the quote's own box",
      view: view({
        name: { text: "Wei Jie", note: null },
        quote: { kind: "pending" },
        text: "Can someone pick up Ah Ma from the clinic at 11?",
      }),
    },
    {
      name: "The person's own: the accent, sent",
      view: view({
        mine: true,
        corners: OUT,
        text: "On my way",
        status: "sent",
      }),
    },
    {
      name: "Removed: the notice, in the secondary label with the removed mark",
      view: view({ removed: true, text: "This message was deleted" }),
    },
    {
      name: "The person's own, removed",
      view: view({
        mine: true,
        corners: OUT,
        removed: true,
        text: "You deleted this message",
      }),
    },
  ];

export function BubblePage() {
  return (
    <OnConversation>
      <Variants>
        {BUBBLES.map((sample) => (
          <Variant key={sample.name} name={sample.name}>
            <Bubble
              view={sample.view}
              words={words(
                sample.view.text ?? "",
                sample.view.mine ? "onMine" : "default",
              )}
              media={null}
              sparkle={
                sample.sparkle === undefined ? null : (
                  <Sparkle count={sample.sparkle} tone="tint" />
                )
              }
            />
          </Variant>
        ))}
      </Variants>
    </OnConversation>
  );
}

type Sample = {
  kind: "message";
  key: string;
  view: BubbleView;
  /** What people reacted with: shown at rest under the bubble. */
  reactions?: readonly ReactionCount[];
};

const ROWS: readonly TimelineEntry<Sample>[] = [
  { kind: "day", key: "day", label: sampleRelativeDay(0) },
  {
    kind: "message",
    key: "1",
    view: view({ text: "Dinner on Friday?" }),
    reactions: [
      { emoji: "👍", count: 1, mine: true },
      { emoji: "❤️", count: 2, mine: false },
    ],
  },
  {
    kind: "message",
    key: "2",
    view: view({
      mine: true,
      corners: OUT,
      text: "Yes, 8 works",
      status: "sent",
    }),
    reactions: [{ emoji: "😂", count: 1, mine: false }],
  },
  {
    kind: "message",
    key: "3",
    view: view({ corners: FIRST_IN, text: "Booked the table" }),
  },
  {
    kind: "message",
    key: "4",
    view: view({ corners: LAST_IN, text: "8pm, at the usual place" }),
  },
];

/** A list that holds nothing: the catalogue's timeline neither follows nor lifts. */
const STILL: TimelineAnchor = {
  attach: NOTHING,
  onScroll: NOTHING,
  onLayout: NOTHING,
  onContentSizeChange: NOTHING,
  onCommit: NOTHING,
  unpin: NOTHING,
  setPadding: NOTHING,
  lift: NOTHING,
  letGo: NOTHING,
  release: NOTHING,
};

/** The timeline, and with `?state=held` the reply sheet's hold: the last message at full tone, the rest dimmed. */
export function TimelinePage() {
  const held = useLocalSearchParams<{ state?: string }>().state === "held";
  return (
    <ConversationFrame>
      <Timeline<Sample>
        rows={ROWS}
        ready
        skeletonAfter={100}
        group={false}
        rise={0}
        typeOf={() => "text"}
        renderMessage={(row: r<Sample>) => (
          <SwipeToReply enabled onReply={NOTHING}>
            <MessageRow
              mine={row.view.mine}
              avatar="none"
              gap={row.view.corners === LAST_IN ? "run" : "between"}
              photo={null}
              grouped={false}
              {...(row.reactions === undefined
                ? {}
                : { reactions: row.reactions })}
              bubble={
                <Bubble
                  view={row.view}
                  words={words(
                    row.view.text ?? "",
                    row.view.mine ? "onMine" : "default",
                  )}
                  media={null}
                  sparkle={null}
                />
              }
            />
          </SwipeToReply>
        )}
        extraData={null}
        start={{ text: "Start of this chat on this phone." }}
        onVisible={NOTHING}
        footer={null}
        anchor={STILL}
        inset={{ top: 8, bottom: 8 }}
        keyboardOffset={0}
        lift={held ? { key: "4", index: 4, above: 0 } : null}
      />
    </ConversationFrame>
  );
}

export function InlineSuggestionsPage() {
  const bubble = (
    <Bubble
      view={view({ text: "Who can send the deck before 3pm?" })}
      words={words("Who can send the deck before 3pm?", "default")}
      media={null}
      sparkle={null}
      grouped
    />
  );
  return (
    <OnConversation>
      <Variants>
        <Variant name="Two suggestions: one Insert glyph on both rows, the second fading">
          <InlineSuggestions
            bubble={bubble}
            shown
            replied={null}
            suggestions={[
              "I can send it by 2",
              "Let me check and get back to you",
            ]}
            status={null}
            onFill={NOTHING}
          />
        </Variant>
        <Variant name="A real reply first">
          <InlineSuggestions
            bubble={bubble}
            shown
            replied={<RepliedQuote name="Daniel" text="On it" />}
            suggestions={["Thanks Daniel"]}
            status={null}
            onFill={NOTHING}
          />
        </Variant>
        <Variant name="A real reply whose sender's name is still being read">
          <InlineSuggestions
            bubble={bubble}
            shown
            replied={<RepliedQuote name={null} text="On it" />}
            suggestions={["Thanks"]}
            status={null}
            onFill={NOTHING}
          />
        </Variant>
        <Variant name="Could not prepare suggestions (the failure state)">
          <InlineSuggestions
            bubble={bubble}
            shown
            replied={null}
            suggestions={[]}
            status={{
              text: "Could not prepare suggestions.",
              retry: { label: "Try again", onPress: NOTHING },
            }}
            onFill={NOTHING}
          />
        </Variant>
      </Variants>
    </OnConversation>
  );
}

export function ReplyStripPage() {
  return (
    <Variants>
      <Variant name="With the sheet's suggestions">
        <ReplyStrip
          name="Mei"
          text="明天的会议几点开始?"
          count={3}
          expand={{ onPress: NOTHING, label: "Show 3 reply suggestions" }}
          replyingLabel="Replying to Mei"
          onClose={NOTHING}
          closeLabel="Cancel reply"
        />
      </Variant>
      <Variant name="A reply with no sheet">
        <ReplyStrip
          name="Ben"
          text="Jom makan tengah hari lepas mesyuarat esok?"
          count={0}
          expand={null}
          replyingLabel="Replying to Ben"
          onClose={NOTHING}
          closeLabel="Cancel reply"
        />
      </Variant>
    </Variants>
  );
}

export function SendRowPage() {
  const bubble = (
    <Bubble
      view={view({ mine: true, corners: OUT, text: "See you at 8" })}
      words={words("See you at 8", "onMine")}
      media={() => <SendAttachment icon="photo" label="Photo: lunch.jpg" />}
      sparkle={null}
    />
  );
  return (
    <Variants>
      <Variant name="Not sent, with Retry">
        <SendRow
          gap="between"
          failed
          bubble={bubble}
          outcome={{
            text: "Not sent ·",
            failure: true,
            retry: {
              label: "Retry",
              accessibilityLabel: "Retry sending: See you at 8",
              onPress: NOTHING,
            },
          }}
        />
      </Variant>
      <Variant name="Not confirmed">
        <SendRow
          gap="run"
          failed={false}
          bubble={bubble}
          outcome={{ text: "Not confirmed by WhatsApp", failure: false }}
        />
      </Variant>
    </Variants>
  );
}

/**
 * The composer's dock at rest: the reply's strip floating over the page, with
 * no band behind it. The scrim comes only with the expanded reply sheet, and
 * the timeline's hold dims the rest of the screen with it (AD0-45).
 */
export function ComposerDockPage() {
  return (
    <ConversationFrame>
      <FloatingLayer keyboardOffset={0}>
        <ComposerDock bottom={24} onHeight={NOTHING} dimmed={false}>
          <ReplyStrip
            name="Mei"
            text="明天的会议几点开始?"
            count={3}
            expand={{ onPress: NOTHING, label: "Show 3 reply suggestions" }}
            replyingLabel="Replying to Mei"
            onClose={NOTHING}
            closeLabel="Cancel reply"
          />
        </ComposerDock>
      </FloatingLayer>
    </ConversationFrame>
  );
}
