import { expect, test } from "bun:test";
import {
  draw,
  env,
  everyNode,
  iconNames,
  loadSource,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// Forward To on the kit (ui.md 3.3; R3-19, R3-20): which kit parts the picker
// composes with which data, and what its controls do. The kit's own contract
// tests pin how those parts look; the pick, the confirmation and the send are
// in chat-forward.unit.test.ts.

const ForwardPicker = await loadSource(
  "features/conversation/components/ForwardPicker.tsx",
  "ForwardPicker",
);
const ScreenStatus = await loadSource(
  "features/conversation/components/ScreenStatus.tsx",
  "ScreenStatus",
);

const PLATFORMS = ["ios", "android"] as const;
const onPlatform = (kind: (typeof PLATFORMS)[number]) => {
  useThemeKind(kind);
  env.system.os = kind;
};

const CHATS = [
  {
    key: "whatsapp:a",
    name: "Mum",
    subtitle: "WhatsApp",
    badge: "whatsapp",
    kind: "person",
  },
  {
    key: "whatsapp:b",
    name: "Family",
    subtitle: "Group · WhatsApp",
    badge: "whatsapp",
    kind: "group",
  },
];

function props(over: r<Record<string, unknown>> = {}, log: string[] = []) {
  return {
    items: CHATS,
    selected: [],
    query: "",
    onQuery: (query: string) => log.push(`query ${query}`),
    disabled: false,
    onPick: (key: string) => log.push(`pick ${key}`),
    ...over,
  };
}

/** The options the picker gave its route, merged in the order it declared them. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

/** The virtualised list the picker draws and the props it was given. */
function listOf(tree: unknown): Record<string, unknown> {
  const list = nodes(tree, "FlashList")[0];
  if (list === undefined) throw new Error("No FlashList");
  return list.props;
}

/** What the list draws for its entry at `index`. */
function rowAt(tree: unknown, index: number): unknown {
  const list = listOf(tree);
  const renderItem = list.renderItem as (info: unknown) => unknown;
  return draw(
    () => renderItem({ item: (list.data as unknown[])[index], index }),
    {},
  );
}

const at = (tree: unknown, find: (node: r<Node>) => boolean) =>
  everyNode(tree).findIndex(find);

test("the bar says Forward To and the content starts below it; the search is a field at the top, not an icon (R3-19)", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const tree = draw(ForwardPicker, props());
    expect(barOf(tree)).toMatchObject({ title: "Forward To" });
    if (kind === "ios") expect(barOf(tree).headerTransparent).toBe(false);
    // No search in the bar, on either platform: the field sits over the list.
    expect(nodes(tree, "Stack.SearchBar")).toHaveLength(0);
    const field = at(tree, (node) => node.props.placeholder === "Search chats");
    expect(field).toBeGreaterThanOrEqual(0);
    expect(field).toBeLessThan(at(tree, (node) => node.type === "FlashList"));
  }
  onPlatform("ios");
});

test("the chats sit under their letters with the A–Z index, as Choose Chats' do (R3-20, AD1-19)", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const grouped = CHATS.map((chat, index) => ({
      ...chat,
      group: index === 0 ? "M" : "F",
    }));
    const tree = draw(ForwardPicker, props({ items: grouped }));
    // Each letter is a header entry of the list, then its chats.
    expect(
      (listOf(tree).data as { key: string }[]).map((entry) => entry.key),
    ).toEqual(["group:M", "whatsapp:a", "group:F", "whatsapp:b"]);
    expect(
      everyNode(tree).some(
        (node) => node.props.accessibilityLabel === "Jump to letter",
      ),
    ).toBe(true);
  }
  onPlatform("ios");
});

test("typing in the search field reports the query, which the screen narrows the chats by", () => {
  onPlatform("ios");
  const log: string[] = [];
  const tree = draw(ForwardPicker, props({ query: "fam" }, log));
  const [input] = nodes(tree, "TextInput");
  expect(input?.props).toMatchObject({
    placeholder: "Search chats",
    value: "fam",
  });
  (input?.props.onChangeText as (text: string) => void)("mum");
  expect(log).toEqual(["query mum"]);
  // On Android the same field shows the query it was given.
  onPlatform("android");
  const [field] = nodes(
    draw(ForwardPicker, props({ query: "fam" })),
    "SearchFieldView",
  );
  expect(field?.props).toMatchObject({
    placeholder: "Search chats",
    value: "fam",
  });
  onPlatform("ios");
});

test("each chat is a single choice (a radio) with its avatar, name and chat app; there is no picked strip and no Select All", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const tree = draw(ForwardPicker, props({ selected: ["whatsapp:b"] }));
    expect((listOf(tree).data as unknown[]).length).toBe(2);
    const mum = rowAt(tree, 0);
    const family = rowAt(tree, 1);
    expect(text(mum)).toContain("Mum");
    expect(text(mum)).toContain("WhatsApp");
    expect(text(family)).toContain("Family");
    expect(text(family)).toContain("Group · WhatsApp");
    expect(pressable(mum, "Mum, WhatsApp").props.accessibilityRole).toBe(
      "radio",
    );
    expect(iconNames(mum)).toContain("radioOff");
    // The chat being confirmed and sent stays marked.
    expect(iconNames(family)).toContain("radioOn");
    expect(listOf(tree).ListHeaderComponent).toBeNull();
    expect(text(tree)).not.toContain("Select all");
  }
  onPlatform("ios");
});

test("each chat is drawn with its own photo, as Chats draws it: the picker's reader is asked for each row's chat (AD5-7)", () => {
  onPlatform("ios");
  const asked: string[] = [];
  const tree = draw(
    ForwardPicker,
    props({
      usePhoto: (key: string) => {
        asked.push(key);
        return key === "whatsapp:a" ? { photo: "file:///mum.jpg" } : {};
      },
    }),
  );
  const [image] = nodes(rowAt(tree, 0), "Image");
  expect(image?.props.source).toEqual({ uri: "file:///mum.jpg" });
  expect(nodes(rowAt(tree, 1), "Image")).toHaveLength(0);
  expect(new Set(asked)).toEqual(new Set(["whatsapp:a", "whatsapp:b"]));
});

test("a tap on a chat is the pick, and replaces the chat picked before", () => {
  onPlatform("ios");
  const log: string[] = [];
  const tree = draw(ForwardPicker, props({ selected: ["whatsapp:a"] }, log));
  (
    pressable(rowAt(tree, 1), "Family, Group · WhatsApp").props
      .onPress as () => void
  )();
  expect(log).toEqual(["pick whatsapp:b"]);
});

test("the chat the message came from is a row that is off: it says so, and a tap on it picks nothing", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const log: string[] = [];
    const items = [
      ...CHATS,
      {
        key: "whatsapp:c",
        name: "Work friends",
        subtitle: "The message is from this chat",
        badge: "whatsapp",
        kind: "person",
        disabled: true,
      },
    ];
    const tree = draw(ForwardPicker, props({ items }, log));
    const source = rowAt(tree, 2);
    expect(text(source)).toContain("The message is from this chat");
    const row = pressable(
      source,
      "Work friends, The message is from this chat",
    );
    expect(row.props.disabled).toBe(true);
    // The others stay pickable.
    expect(pressable(rowAt(tree, 0), "Mum, WhatsApp").props.disabled).toBe(
      false,
    );
    expect(log).toEqual([]);
  }
  onPlatform("ios");
});

test("while the message is not ready, or a forward is going, no chat can be picked", () => {
  onPlatform("ios");
  const log: string[] = [];
  const ready = draw(ForwardPicker, props({}, log));
  expect(pressable(rowAt(ready, 0), "Mum, WhatsApp").props.disabled).toBe(
    false,
  );
  const waiting = draw(
    ForwardPicker,
    props({ disabled: true, note: "Getting the file ready…" }, log),
  );
  expect(pressable(rowAt(waiting, 0), "Mum, WhatsApp").props.disabled).toBe(
    true,
  );
  // The reason is said above the search, so the person is not left wondering.
  const note = at(waiting, (node) => text(node) === "Getting the file ready…");
  expect(note).toBeGreaterThanOrEqual(0);
  expect(note).toBeLessThan(
    at(waiting, (node) => node.props.placeholder === "Search chats"),
  );
  expect(text(ready)).not.toContain("Getting the file ready…");
});

test("what the list is doing shows in the chats' place, or after them; reaching the end reads the next page", () => {
  onPlatform("ios");
  const none = draw(
    ForwardPicker,
    props({
      items: [],
      query: "zzz",
      status: { state: "empty", label: "No chats match." },
    }),
  );
  expect(text(draw(() => listOf(none).ListEmptyComponent, {}))).toContain(
    "No chats match.",
  );
  const more = draw(
    ForwardPicker,
    props({
      status: { state: "more", label: "More chats", onMore: () => undefined },
    }),
  );
  expect(text(draw(() => listOf(more).ListFooterComponent, {}))).toContain(
    "More chats",
  );
  expect(listOf(more).onEndReached).toBeUndefined();
  const log: string[] = [];
  const paging = draw(
    ForwardPicker,
    props({ onEndReached: () => log.push("more") }),
  );
  (listOf(paging).onEndReached as () => void)();
  expect(log).toEqual(["more"]);
});

test("a screen with nothing to show names itself in the bar and says why under it: reading, could not read with Try again, or nothing here", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const log: string[] = [];
    const gone = draw(ScreenStatus, {
      title: "Forward To",
      status: { title: "This message is not on this phone." },
    });
    expect(barOf(gone)).toMatchObject({ title: "Forward To" });
    const empty = draw(() => listOf(gone).ListEmptyComponent, {});
    expect(text(empty)).toContain("This message is not on this phone.");
    const failed = draw(
      () =>
        listOf(
          draw(ScreenStatus, {
            title: "Message Info",
            status: {
              state: "failed",
              title: "Could not read this message's info.",
              action: { label: "Try again", onPress: () => log.push("again") },
            },
          }),
        ).ListEmptyComponent,
      {},
    );
    expect(text(failed)).toContain("Could not read this message's info.");
    (pressable(failed, "Try again").props.onPress as () => void)();
    expect(log).toEqual(["again"]);
  }
  onPlatform("ios");
});
