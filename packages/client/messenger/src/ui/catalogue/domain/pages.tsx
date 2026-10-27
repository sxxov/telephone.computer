import {
  ChatRow,
  MemoryRow,
  Surface,
  type ChatRowProps,
  type MemoryRowProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";
import { sampleDay, sampleWhen } from "../sampleTime";

const CHATS: readonly (ChatRowProps & { name: string })[] = [
  {
    name: "Unread group",
    title: "Family",
    preview: "see you at 8, and bring the cake",
    sender: "Aisha",
    time: sampleWhen(0, 9, 41),
    unread: 3,
    avatar: { name: "Family", badge: "whatsapp", kind: "group" },
    onPress: NOTHING,
  },
  {
    name: "With its account, where there is room",
    title: "Ben",
    account: "Work phone",
    preview: "Thanks, I will collect it this evening",
    time: sampleWhen(10, 16, 5),
    avatar: { name: "Ben", badge: "whatsapp" },
    onPress: NOTHING,
  },
  {
    name: "With a note and its account: no room, so left out",
    title: "+1 555-010-0006",
    note: "~Ben",
    account: "Work phone",
    preview: "Thanks, I will collect it this evening",
    time: sampleWhen(10, 16, 5),
    unread: 1,
    avatar: { name: "Ben", badge: "whatsapp" },
    onPress: NOTHING,
  },
  {
    name: "Read",
    title: "Ben",
    preview: "Thanks!",
    time: sampleWhen(1, 21, 15),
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

const MEMORIES: readonly (MemoryRowProps & {
  name: string;
  context?: "modal";
})[] = [
  {
    name: "In search: yours",
    text: "Dinner on Friday at 8, at the usual place",
    owner: "Yours",
    source: { title: `Tan family · ${sampleDay(15)}`, network: "whatsapp" },
    space: "Family Space",
    sources: "2 sources",
    onPress: NOTHING,
  },
  {
    name: "Shared, and replaced",
    text: "Court 3 is booked for Saturday",
    owner: "Shared by Mei",
    source: { title: `Badminton · ${sampleDay(18)}`, network: "instagram" },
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
    source: { title: `Family Space · ${sampleDay(15)}` },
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
