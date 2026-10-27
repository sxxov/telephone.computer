import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Row, type ScreenHeaderProps } from "../../index";
import { NOTHING } from "../Demo";
import { sampleWhen } from "../sampleTime";

/** A chat of the sample list. */
export type SampleChat = {
  id: string;
  title: string;
  preview: string;
  time: string;
  badge?: number;
};

const NAMES = [
  "Mum",
  "Tan family",
  "Office — Q4 launch",
  "Hafiz",
  "Wei Jie Tan",
  "Aisha Rahman",
  "Badminton Thursdays",
  "Priya",
  "Landlord",
  "Uncle Lim",
  "Book club",
  "Dentist",
];

/** The names above that are group chats: their avatars take the group's shape (Android's rounded square), as in the app. */
const GROUPS = new Set([
  "Tan family",
  "Office — Q4 launch",
  "Badminton Thursdays",
  "Book club",
]);

/** A sample chat's avatar: a person's circle, or a group's shape. */
function avatarOf(title: string) {
  return {
    kind: "avatar",
    name: title,
    ...(GROUPS.has(title) ? { group: true } : {}),
  } as const;
}

const PREVIEWS = [
  "See you at 8, I'll bring the durian",
  "Ah Ma's birthday dinner is on Saturday",
  "Deck is in the shared folder",
  "Ok noted",
];

/** Twelve chats, newest first, the first two unread. */
export const CHATS: readonly SampleChat[] = NAMES.map(
  (title: string, index: number) => ({
    id: String(index),
    title,
    preview: PREVIEWS[index % PREVIEWS.length] ?? "",
    time:
      index < 3
        ? sampleWhen(0, 9, 41 - index * 7)
        : sampleWhen(index - 2, 18, 0),
    ...(index < 2 ? { badge: 3 - index } : {}),
  }),
);

/** A sample chat as the chat density's row. */
export function chatRow(chat: r<SampleChat>) {
  return (
    <Row
      density="chat"
      title={chat.title}
      subtitle={chat.preview}
      leading={avatarOf(chat.title)}
      meta={{
        time: chat.time,
        ...(chat.badge === undefined ? {} : { badge: chat.badge }),
      }}
      onPress={NOTHING}
    />
  );
}

/** The chats picked in selection mode's samples: the first two, as "2 selected" says. */
const PICKED = new Set(["0", "1"]);

/** A sample chat in selection mode: its mark (Android: the picked avatar; iOS: the leading round check). */
export function pickedChatRow(chat: r<SampleChat>) {
  return (
    <Row
      density="chat"
      title={chat.title}
      subtitle={chat.preview}
      leading={avatarOf(chat.title)}
      selection={{ kind: "multi", selected: PICKED.has(chat.id) }}
      meta={{ time: chat.time }}
      onPress={NOTHING}
    />
  );
}

/** A sample person as the contact density's row, a segment of one group. */
export function personRow(chat: r<SampleChat>, index: number, count: number) {
  return (
    <Row
      density="contact"
      title={chat.title}
      subtitle="WhatsApp"
      leading={avatarOf(chat.title)}
      segment={{ index, count }}
      onPress={NOTHING}
    />
  );
}

/** The catalogue page's query: `?display=inline`, `?surface=page`, `?state=empty`. */
export function useQuery(): Record<string, string | undefined> {
  return useLocalSearchParams<Record<string, string>>();
}

/** The chats page's header: the large title, search and the Space pills, with their state. */
export function useChatsHeader(): ScreenHeaderProps {
  const [query, setQuery] = useState("");
  const [space, setSpace] = useState("all");
  return {
    title: "Chats",
    search: {
      value: query,
      onChange: setQuery,
      placeholder: "Search messages and memories",
    },
    filters: {
      items: [
        { key: "all", label: "All" },
        { key: "family", label: "Family", count: 7 },
        { key: "work", label: "Work", count: 1 },
      ],
      selected: space,
      onChange: setSpace,
      add: { label: "New Space", onPress: NOTHING },
      accessibilityLabel: "Spaces",
    },
  };
}
