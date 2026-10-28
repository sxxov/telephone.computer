import { View } from "react-native";
import {
  Bubble,
  InlineSuggestions,
  MessageListSkeleton,
  SuggestionList,
  Text,
  type BubbleView,
} from "../../index";
import { useTheme } from "../../theme/useTheme";
import { NOTHING, Variant, Variants } from "../Demo";
import { sampleClock } from "../sampleTime";
import { OnConversation } from "./conversation";

const IN = { topLeft: 18, topRight: 18, bottomRight: 18, bottomLeft: 6 };
const SENT = sampleClock(8, 44);

/** A sample message, as the conversation's timeline holds one. */
function message(text: string, mine = false): BubbleView {
  return {
    mine,
    corners: mine
      ? { topLeft: 18, topRight: 18, bottomRight: 6, bottomLeft: 18 }
      : IN,
    name: null,
    quote: null,
    text,
    removed: false,
    time: SENT,
    sentAt: 0,
    edited: false,
    status: null,
    photo: false,
    label: `${text}, ${SENT}`,
  };
}

function words(text: string, tone: "default" | "onMine") {
  return () => (
    <Text textStyle="body" tone={tone}>
      {text}
    </Text>
  );
}

/** A box the height of a short timeline, so a placeholder and its content are seen at one size. */
function Box(props: r<{ children: React.ReactNode }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        height: 280,
        overflow: "hidden",
        borderRadius: theme.radius.card,
        backgroundColor: theme.color.surface.conversation.canvas,
      }}
    >
      {props.children}
    </View>
  );
}

/** The conversation's loading states beside what replaces them (OWN-6, T13): placeholder messages, the inline group's rows, the reply sheet's rows. */
export function MessageSkeletonPage() {
  const bubble = (
    <Bubble
      view={message("Who can send the deck before 3pm?")}
      words={words("Who can send the deck before 3pm?", "default")}
      media={null}
      sparkle={null}
      grouped
    />
  );
  return (
    <OnConversation>
      <Variants>
        <Variant name="Placeholder messages while the first page is read (the list's size, above the composer)">
          <Box>
            <MessageListSkeleton bottom={8} group={false} />
          </Box>
        </Variant>
        <Variant name="In a group: the avatar column and a name line">
          <Box>
            <MessageListSkeleton bottom={8} group />
          </Box>
        </Variant>
        <Variant name="The group's rows while its suggestions are read: two rows at their final size">
          <InlineSuggestions
            bubble={bubble}
            shown
            replied={null}
            suggestions={[]}
            loading
            status={null}
            onFill={NOTHING}
          />
        </Variant>
        <Variant name="The same group with its suggestions: nothing moved">
          <InlineSuggestions
            bubble={bubble}
            shown
            replied={null}
            suggestions={["I can send it by 2", "Let me check and get back"]}
            status={null}
            onFill={NOTHING}
          />
        </Variant>
        <Variant name="The sheet's rows while they are read: three at their final size">
          <SuggestionList items={[]} onPick={NOTHING} loading />
        </Variant>
      </Variants>
    </OnConversation>
  );
}
