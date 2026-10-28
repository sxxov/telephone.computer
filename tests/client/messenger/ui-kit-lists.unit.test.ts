import { expect, test } from "bun:test";
import {
  draw,
  env,
  nodes,
  styleOf,
  useThemeKind,
  type Component,
} from "./ui.support";
import { folderContract, kitModule, noop } from "./ui-kit.support";

// RFC §7.3: RowContent (types only), Row, FormRow, FormSection, ListSection, SelectionMark, PagedSection,
// ListStatus, EmptyState; and LetterIndex (§5.1). GroupedList with ListHeader and ListFooter draw a long list
// of groups item by item (UL-22: Search's results and the Sources sheet). FormBlock is a form's plain block of
// cards (UL-25).
const RFC = [
  "EmptyState",
  "FormBlock",
  "FormRow",
  "FormSection",
  "GroupedList",
  "LetterIndex",
  "ListFooter",
  "ListHeader",
  "ListSection",
  "ListStatus",
  "MemoryRowSkeleton",
  "PagedSection",
  "Row",
  "RowSkeleton",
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
  FormBlock: { props: { children: "Cards" }, shows: "Cards" },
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
  GroupedList: {
    props: {
      items: ["Recent searches"],
      keyOf: (item: string) => item,
      kindOf: () => "header",
      renderItem: (item: string) => item,
    },
    shows: "Recent searches",
  },
  // iOS draws the letters, Android the fast scroller (AD0-102): the platforms' own look is checked in ui-kit-patterns.
  LetterIndex: { props: { letters: ["A", "B"], onChange: noop } },
  ListFooter: {
    props: { text: "Shared memories never include other members' messages." },
    shows: "Shared memories never include other members' messages.",
  },
  ListHeader: { props: { title: "Memories", first: true }, shows: "Memories" },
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
  RowSkeleton: {
    props: { density: "chat", leading: "avatar", subtitle: true, time: true },
  },
  MemoryRowSkeleton: { props: {} },
  SelectionMark: { props: { kind: "single", selected: true } },
});

const ListStatus = (await kitModule("lists/index.ts")).ListStatus as Component;
const { sectionMetrics } = (await kitModule("theme/rows.ts")) as {
  sectionMetrics: (theme: unknown, width: number) => { textInset: number };
};

test("a list's status is left-aligned on its section headers' edge on both platforms, not centred under them (AD0-44)", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const edge = sectionMetrics(env.theme, env.window.width).textInset;
    for (const state of ["loading", "empty", "failed"] as const) {
      const tree = draw(ListStatus, {
        state,
        label: "Searching",
        ...(state === "failed" ? { onRetry: noop } : {}),
      });
      const [outer] = nodes(tree, "View");
      expect(styleOf(outer!)).toMatchObject({
        alignItems: "flex-start",
        paddingHorizontal: edge,
      });
    }
  }
  useThemeKind("ios");
});
