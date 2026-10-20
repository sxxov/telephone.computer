import { folderContract, noop } from "./ui-kit.support";

// RFC §7.3: RowContent (types only), Row, FormRow, FormSection, ListSection, SelectionMark, PagedSection,
// ListStatus, EmptyState; and LetterIndex (§5.1).
const RFC = [
  "EmptyState",
  "FormRow",
  "FormSection",
  "LetterIndex",
  "ListSection",
  "ListStatus",
  "PagedSection",
  "Row",
  "SelectionMark",
];

const read = {
  items: [{ id: "a", name: "Aisha" }],
  state: "ready",
  hasMore: true,
  loadingMore: false,
  loadMore: noop,
  retry: noop,
};

folderContract("lists", RFC, {
  EmptyState: {
    props: {
      icon: "chats",
      title: "No chats yet",
      body: "Link an app to see them here.",
      action: { label: "Link an app", onPress: noop },
    },
    shows: "No chats yet",
  },
  FormRow: {
    props: {
      title: "iPhone 17",
      subtitle: "This phone",
      leading: { kind: "icon", icon: "phone" },
      trailing: {
        kind: "button",
        label: "Revoke",
        tone: "destructive",
        onPress: noop,
      },
    },
    shows: "iPhone 17",
  },
  FormSection: {
    props: { title: "Devices", footer: "Signed in.", children: "Rows" },
    shows: "Rows",
  },
  LetterIndex: { props: { letters: ["A", "B"], onChange: noop }, shows: "A" },
  ListSection: {
    props: { title: "Recent", children: "Rows" },
    shows: "Recent",
  },
  ListStatus: {
    props: { state: "failed", label: "Couldn't read chats", onRetry: noop },
    shows: "Try again",
  },
  PagedSection: {
    props: {
      title: "Members",
      read,
      row: (item: r<{ id: string; name: string }>) => ({
        key: item.id,
        title: item.name,
      }),
      noun: "members",
      empty: "No members yet",
    },
    shows: "Aisha",
  },
  Row: {
    props: {
      density: "chat",
      title: "Family",
      subtitle: "See you at 8",
      leading: { kind: "avatar", name: "Family", badge: "whatsapp" },
      meta: { time: "09:41", badge: 2 },
      onPress: noop,
    },
    shows: "See you at 8",
  },
  SelectionMark: { props: { kind: "single", selected: true } },
});
