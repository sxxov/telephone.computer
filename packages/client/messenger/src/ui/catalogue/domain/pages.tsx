import { useState } from "react";
import {
  Bubble,
  ChatRow,
  Composer,
  ConversationHeader,
  InlineSuggestions,
  MediaViewer,
  MemoryRow,
  Surface,
  Timeline,
  type BubbleProps,
  type ChatRowProps,
  type ComposerProps,
  type ConversationHeaderProps,
  type InlineSuggestionsProps,
  type MediaViewerProps,
  type MemoryRowProps,
  type TimelineProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

const CHATS: readonly (ChatRowProps & { name: string })[] = [
  {
    name: "Unread group",
    title: "Family",
    preview: "see you at 8, and bring the cake",
    sender: "Aisha",
    time: "09:41",
    unread: 3,
    avatar: { name: "Family", badge: "whatsapp", kind: "group" },
    onPress: NOTHING,
  },
  {
    name: "With a note and its account",
    title: "+1 555-010-0006",
    note: "~Ben · Work phone",
    preview: "Thanks, I will collect it this evening",
    time: "Oct 17",
    unread: 1,
    avatar: { name: "Ben", badge: "whatsapp" },
    onPress: NOTHING,
  },
  {
    name: "Read",
    title: "Ben",
    preview: "Thanks!",
    time: "Yesterday",
    avatar: { name: "Ben", badge: "instagram" },
    onPress: NOTHING,
  },
  {
    name: "Being picked",
    title: "Work",
    preview: "The deck is in the drive",
    avatar: { name: "Work", badge: "facebook_messenger" },
    selection: { kind: "multi", selected: true },
    onPress: NOTHING,
  },
];

export function ChatRowPage() {
  return (
    <Variants>
      {CHATS.map(({ name, ...chat }) => (
        <Variant key={name} name={name}>
          <ChatRow {...chat} />
        </Variant>
      ))}
    </Variants>
  );
}

const BUBBLES: readonly (BubbleProps & { name: string })[] = [
  {
    name: "In, in a group",
    direction: "in",
    text: "See you at 8",
    time: "09:41",
    sender: "Aisha",
  },
  { name: "Out", direction: "out", text: "On my way", time: "09:42" },
  {
    name: "Joined below",
    direction: "out",
    text: "Bringing cake",
    time: "09:42",
    joined: { above: false, below: true },
  },
];

export function BubblePage() {
  return (
    <Variants>
      {BUBBLES.map(({ name, ...bubble }) => (
        <Variant key={name} name={name}>
          <Bubble {...bubble} />
        </Variant>
      ))}
    </Variants>
  );
}

type Message = { id: string; bubble: BubbleProps };

const MESSAGES: readonly Message[] = [
  {
    id: "1",
    bubble: {
      direction: "in",
      text: "Dinner on Friday?",
      time: "09:40",
      sender: "Aisha",
    },
  },
  {
    id: "2",
    bubble: { direction: "out", text: "Yes, 8 works", time: "09:41" },
  },
  {
    id: "3",
    bubble: { direction: "in", text: "Booked", time: "09:43", sender: "Aisha" },
  },
];

export function TimelinePage() {
  const timeline: TimelineProps<Message> = {
    items: MESSAGES,
    keyOf: (message) => message.id,
    renderItem: (message) => <Bubble {...message.bubble} />,
  };
  return <Timeline {...timeline} />;
}

const HEADER: ConversationHeaderProps = {
  title: "Family",
  subtitle: "WhatsApp · 5 members",
  avatar: { name: "Family", badge: "whatsapp" },
  onPress: NOTHING,
};

export function ConversationHeaderPage() {
  return (
    <Variants>
      <ConversationHeader {...HEADER} />
    </Variants>
  );
}

export function ComposerPage() {
  const [text, setText] = useState("");
  const composer: ComposerProps = {
    value: text,
    onChange: setText,
    placeholder: "Message",
    onSend: () => setText(""),
    sendLabel: "Send",
    onAttach: NOTHING,
  };
  return (
    <Variants>
      <Composer {...composer} />
    </Variants>
  );
}

const SUGGESTIONS: InlineSuggestionsProps = {
  suggestions: [
    { key: "a", text: "On my way" },
    { key: "b", text: "Running 10 minutes late" },
    { key: "c", text: "Can we make it 8:30?" },
  ],
  onFill: NOTHING,
  fillLabel: "Use this reply",
};

export function InlineSuggestionsPage() {
  return (
    <Variants>
      <InlineSuggestions {...SUGGESTIONS} />
    </Variants>
  );
}

/** A grey square, drawn from the page itself: the catalogue reads nothing from the network. */
const GREY =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";

const PHOTO: MediaViewerProps = {
  uri: GREY,
  accessibilityLabel: "A grey photo",
  onClose: NOTHING,
};

export function MediaViewerPage() {
  return <MediaViewer {...PHOTO} />;
}

const MEMORIES: readonly (MemoryRowProps & {
  name: string;
  context?: "modal";
})[] = [
  {
    name: "In search: yours",
    text: "Dinner on Friday at 8, at the usual place",
    owner: "Yours",
    source: { title: "Tan family · 12 Oct", network: "whatsapp" },
    space: "Family Space",
    sources: "2 sources",
    onPress: NOTHING,
  },
  {
    name: "Shared, and replaced",
    text: "Court 3 is booked for Saturday",
    owner: "Shared by Mei",
    source: { title: "Badminton · 9 Oct", network: "instagram" },
    replacedBy: "Replaced by “Court 5 is booked for Saturday”",
    sources: "1 source",
    onPress: NOTHING,
  },
  {
    name: "In a sheet: lighter than the sheet (§0 R-1)",
    context: "modal",
    text: "Ben's birthday is 3 March",
    owner: "Yours",
    lines: 3,
    onPress: NOTHING,
  },
  {
    name: "The top of Sources",
    context: "modal",
    size: "heading",
    text: "Dinner on Friday at 8",
    owner: "Yours",
    source: { title: "Family Space · 12 Oct" },
  },
];

/** Each memory as a group of one on the page, or in a sheet, as the screens place it. */
export function MemoryRowPage() {
  return (
    <Variants>
      {MEMORIES.map(({ name, context, ...memory }) => (
        <Variant key={name} name={name}>
          <Surface
            level="base"
            padding="item"
            {...(context === undefined ? {} : { context })}
          >
            <MemoryRow {...memory} segment={{ index: 0, count: 1 }} />
          </Surface>
        </Variant>
      ))}
    </Variants>
  );
}
