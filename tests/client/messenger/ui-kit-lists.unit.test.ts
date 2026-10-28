import { expect, test } from "bun:test";
import {
  draw,
  env,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Component,
} from "./ui.support";
import { folderContract, kitModule, noop } from "./ui-kit.support";
import { buttonOff } from "./space-native.support";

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
const ListHeader = (await kitModule("lists/index.ts")).ListHeader as Component;
const PagedSection = (await kitModule("lists/index.ts"))
  .PagedSection as Component;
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

test("a section header starts at the rows' text, and flush, on a page of plain blocks, at the page's margin, with the group's space above it unless it is the first", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const inset = sectionMetrics(env.theme, env.window.width).textInset;
    const padding = (flush: boolean, first = false) => {
      const tree = draw(ListHeader, { title: "Consent", flush, first });
      const wrapper = nodes(tree, "View").find(
        (node) => styleOf(node).paddingHorizontal !== undefined,
      );
      return styleOf(wrapper!).paddingHorizontal;
    };
    expect(padding(false)).toBe(inset);
    expect(padding(true)).toBe(0);
    const above = (first: boolean) =>
      styleOf(
        nodes(
          draw(ListHeader, { title: "Consent", flush: true, first }),
          "View",
        )[0]!,
      ).marginTop;
    expect(above(false)).toBe(env.theme.layout.section);
    expect(above(true)).toBe(0);
  }
  useThemeKind("ios");
});

test("a failed read asked again shows Try again's spinner by the button's busy state and the loader's rule: none under 300 ms, up at 300 ms, held 500 ms after the answer, never disabled, and a press during the retry does nothing (DEVICES-3)", () => {
  const realNow = Date.now;
  const realTimeout = globalThis.setTimeout;
  let now = 1000;
  const timers: { at: number; run: () => void }[] = [];
  Date.now = () => now;
  globalThis.setTimeout = ((run: () => void, wait: number) =>
    timers.push({ at: now + wait, run })) as unknown as typeof setTimeout;
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (next === undefined || next.at > end) break;
      timers.shift();
      now = Math.max(now, next.at);
      next.run();
    }
    now = end;
  };
  try {
    for (const kind of ["ios", "android"] as const) {
      useThemeKind(kind);
      const pressed: string[] = [];
      const props = (retrying: boolean) => ({
        title: "Devices",
        read: {
          ...read,
          items: [],
          state: "failed",
          failed: true,
          hasMore: false,
          retrying,
          retry: () => pressed.push("retry"),
        },
        row: () => ({ key: "none", title: "none" }),
        noun: "devices",
        empty: "No devices",
      });
      const spinning = (tree: unknown) =>
        kind === "ios"
          ? nodes(tree, "ProgressView").length > 0
          : nodes(tree, "ButtonView").some(
              (node) =>
                node.props.label === "Try again" &&
                node.props.contentColor === "transparent",
            ) && nodes(tree, "LoadingIndicator").length > 0;
      const mounted = mount(PagedSection, props(false));
      mounted.flush();
      expect(spinning(mounted.tree), kind).toBe(false);
      // The retry starts: the row and the button stay as they were, enabled, for the first 300 ms.
      mounted.update(props(true));
      mounted.flush();
      advance(299);
      mounted.flush();
      expect(spinning(mounted.tree), kind).toBe(false);
      advance(1);
      mounted.flush();
      expect(spinning(mounted.tree), kind).toBe(true);
      // Busy, not disabled: the button keeps its colours; a press in flight asks nothing again.
      expect(buttonOff(mounted.tree, "Try again"), kind).toBe(false);
      const press = nodes(
        mounted.tree,
        kind === "ios" ? "SwiftButton" : "ButtonView",
      )[0]?.props[kind === "ios" ? "onPress" : "onButtonPress"] as () => void;
      press();
      expect(pressed, kind).toEqual([]);
      // The answer is in (failed again): the spinner stays for at least 500 ms after it came up.
      advance(200);
      mounted.update(props(false));
      mounted.flush();
      expect(spinning(mounted.tree), kind).toBe(true);
      advance(300);
      mounted.flush();
      expect(spinning(mounted.tree), kind).toBe(false);
      mounted.unmount();
    }
  } finally {
    Date.now = realNow;
    globalThis.setTimeout = realTimeout;
    useThemeKind("ios");
  }
});
