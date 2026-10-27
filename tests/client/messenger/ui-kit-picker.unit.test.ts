import { expect, test } from "bun:test";
import {
  draw,
  env,
  everyNode,
  iconNames,
  load,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { kitModule, noop } from "./ui-kit.support";

// The pickers' rules (ui-library.md §7.8; §0 R-5, R-6): SelectableList's order with the picked strip pinned
// outside the scrolling list (R3-42) and the help under the strip (R3-43), its marks and limits, and the
// searchable single choice in a sheet. Rules, not looks.

const patterns = await kitModule("patterns/index.ts");
const SelectableList = patterns.SelectableList as Component;
const SelectedStrip = patterns.SelectedStrip as Component;
const PickerSheet = patterns.SearchablePickerSheet as Component;
const { nextPicks, entriesOf, jumpIndex, shareIndex, shareLetter } =
  (await kitModule("patterns/selection.ts")) as {
    nextPicks: (
      selected: readonly string[],
      key: string,
      max: number | undefined,
    ) => readonly string[];
    entriesOf: (items: readonly unknown[]) => Record<string, unknown>[];
    jumpIndex: (entries: readonly unknown[], letter: string) => number | null;
    shareIndex: (entries: readonly unknown[], share: number) => number;
    shareLetter: (entries: readonly unknown[], share: number) => string | null;
  };

const PLATFORMS = ["ios", "android"] as const;

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

const press = (node: r<Node>) => (node.props.onPress as () => void)();

const CHATS = [
  { key: "aisha", name: "Aisha Rahman", subtitle: "WhatsApp", group: "A" },
  { key: "ahmad", name: "Ahmad", subtitle: "Instagram", group: "A" },
  { key: "ben", name: "Ben Ong", subtitle: "Messenger", group: "B" },
];

type Picker = Record<string, unknown>;

function picker(overrides: r<Picker> = {}): Picker {
  return {
    title: "Choose Chats",
    help: "Your Space makes its memories from the chats you pick here.",
    items: CHATS,
    selected: ["ben"],
    onChange: noop,
    stripPlaceholder: "Chats you pick show here.",
    selectAll: {
      label: "Select all chats",
      caption: "Includes chats you link later",
      selected: false,
      onChange: noop,
    },
    search: { value: "", onChange: noop, placeholder: "Search chats" },
    action: { primary: { label: "Continue", onPress: noop } },
    ...overrides,
  };
}

/** The list's virtualised part: the FlashList and its props. */
function listOf(tree: unknown): Record<string, unknown> {
  const list = nodes(tree, "FlashList")[0];
  if (list === undefined) throw new Error("No FlashList");
  return list.props;
}

/** What the list draws for its entry at `index`. */
function itemAt(tree: unknown, index: number): unknown {
  const list = listOf(tree);
  const data = list.data as unknown[];
  const renderItem = list.renderItem as (info: unknown) => unknown;
  return draw(() => renderItem({ item: data[index], index }), {});
}

/** Where the first host element that passes `find` sits in document order. */
function at(tree: unknown, find: (node: r<Node>) => boolean): number {
  return everyNode(tree).findIndex(find);
}

test("the picker's order is title, the picked strip, the help, the search, then the list and the bottom action (§0 R-6, R3-43)", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const tree = draw(SelectableList, picker());
    const textAt = (words: string) =>
      at(tree, (node) => node.type === "Text" && text(node).includes(words));
    const order = [
      textAt("Choose Chats"),
      at(tree, (node) => node.props.accessibilityLabel === "Remove Ben Ong"),
      textAt("Your Space makes"),
      at(tree, (node) => node.props.placeholder === "Search chats"),
      at(tree, (node) => node.type === "FlashList"),
    ];
    expect(order.every((index: number) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The bottom action: iOS's words are text, Android's the module's button label.
    const buttons = nodes(tree, "ButtonView").map((node) =>
      String(node.props.label),
    );
    expect(`${text(tree)} ${buttons.join(" ")}`).toContain("Continue");
  }
  onPlatform("ios");
});

test("the picked strip is pinned outside the scrolling list, so it never scrolls away (R3-42), and pressing a pick takes it out", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const changes: (readonly string[])[] = [];
    const tree = draw(
      SelectableList,
      picker({
        selected: ["ben", "aisha"],
        onChange: (next: readonly string[]) => changes.push(next),
      }),
    );
    // The strip is outside the one virtualised list, so it never scrolls with it.
    const lists = nodes(tree, "FlashList");
    expect(lists).toHaveLength(1);
    expect(
      nodes(lists[0], "Pressable").some(
        (node: r<Node>) =>
          node.props.accessibilityLabel === "Remove Aisha Rahman",
      ),
    ).toBe(false);
    expect(text(tree)).toContain("Ben");
    press(pressable(tree, "Remove Aisha Rahman"));
    expect(changes).toEqual([["ben"]]);
  }
  onPlatform("ios");
});

test("with nothing picked the strip keeps its height and says where the picks will show", () => {
  onPlatform("android");
  const tree = draw(SelectableList, picker({ selected: [] }));
  expect(text(tree)).toContain("Chats you pick show here.");
  const strip = draw(SelectedStrip, {
    items: [],
    onRemove: noop,
    placeholder: "Chats you pick show here.",
  });
  // The placeholder sits over an invisible pick, which keeps the strip as tall as it is with picks.
  expect(
    everyNode(strip).some(
      (node: r<Node>) =>
        node.props.style !== undefined &&
        JSON.stringify(node.props.style).includes('"opacity":0'),
    ),
  ).toBe(true);
  expect(draw(SelectedStrip, { items: [], onRemove: noop })).toBeNull();
  onPlatform("ios");
});

test("a multiple choice is a round check on iOS and a checkbox on Android, a single one a radio on both (§0 R-5)", () => {
  const expected = {
    ios: { picked: "checkCircle", unpicked: "radioOff" },
    android: { picked: "check", unpicked: "checkboxOff" },
  } as const;
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const multi = draw(SelectableList, picker({ selected: ["aisha"] }));
    // Entry 0 is the A header; 1 is Aisha (picked), 2 is Ahmad.
    expect(iconNames(itemAt(multi, 1))).toContain(expected[kind].picked);
    expect(iconNames(itemAt(multi, 2))).toContain(expected[kind].unpicked);
    const row = (tree: unknown, index: number) =>
      pressable(itemAt(tree, index), "Aisha Rahman, WhatsApp");
    expect(row(multi, 1).props.accessibilityRole).toBe("checkbox");
    const single = draw(
      SelectableList,
      picker({ max: 1, selected: ["aisha"] }),
    );
    expect(row(single, 1).props.accessibilityRole).toBe("radio");
    expect(iconNames(itemAt(single, 1))).toContain("radioOn");
    // One pick at a time: no strip, no Select All.
    expect(text(single)).not.toContain("Chats you pick show here.");
    expect(listOf(single).ListHeaderComponent).toBeNull();
  }
  onPlatform("ios");
});

test("pressing a row toggles it, a single choice replaces the pick, and rows past `max` are off", () => {
  onPlatform("ios");
  const changes: (readonly string[])[] = [];
  const onChange = (next: readonly string[]) => changes.push(next);
  const multi = draw(SelectableList, picker({ onChange }));
  press(pressable(itemAt(multi, 1), "Aisha Rahman, WhatsApp"));
  press(pressable(itemAt(multi, 4), "Ben Ong, Messenger"));
  expect(changes).toEqual([["ben", "aisha"], []]);
  const single = draw(SelectableList, picker({ onChange, max: 1 }));
  press(pressable(itemAt(single, 1), "Aisha Rahman, WhatsApp"));
  expect(changes.at(-1)).toEqual(["aisha"]);
  const full = draw(SelectableList, picker({ max: 1, selected: [] }));
  expect(
    pressable(itemAt(full, 1), "Aisha Rahman, WhatsApp").props.disabled,
  ).toBe(false);
  const capped = draw(
    SelectableList,
    picker({ max: 2, selected: ["ben", "ahmad"] }),
  );
  expect(
    pressable(itemAt(capped, 1), "Aisha Rahman, WhatsApp").props.disabled,
  ).toBe(true);
  expect(pressable(itemAt(capped, 2), "Ahmad, Instagram").props.disabled).toBe(
    false,
  );
});

test("Select All is its own choice above the list, with what it means under its label", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const all: boolean[] = [];
    const tree = draw(
      SelectableList,
      picker({
        selectAll: {
          label: "Select all chats",
          caption: "Includes chats you link later",
          selected: false,
          onChange: (on: boolean) => all.push(on),
        },
      }),
    );
    const header = draw(() => listOf(tree).ListHeaderComponent, {});
    expect(text(header)).toContain("Includes chats you link later");
    const row = pressable(
      header,
      "Select all chats, Includes chats you link later",
    );
    expect(row.props.accessibilityRole).toBe("checkbox");
    press(row);
    expect(all).toEqual([true]);
  }
  onPlatform("ios");
});

test("rows sit under their group's header, each a segment of its group; Android's headers stick once the list is laid out", () => {
  expect(entriesOf(CHATS).map((entry) => [entry.kind, entry.key])).toEqual([
    ["header", "group:A"],
    ["row", "aisha"],
    ["row", "ahmad"],
    ["header", "group:B"],
    ["row", "ben"],
  ]);
  expect(entriesOf(CHATS).map((entry) => entry.segment ?? null)).toEqual([
    null,
    { index: 0, count: 2 },
    { index: 1, count: 2 },
    null,
    { index: 0, count: 1 },
  ]);
  expect(
    entriesOf([{ key: "x", name: "X" }]).map((entry) => entry.kind),
  ).toEqual(["row"]);
  onPlatform("android");
  const props = picker();
  const shown = mount(SelectableList, props);
  expect(listOf(shown.tree).stickyHeaderIndices).toBeUndefined();
  (listOf(shown.tree).onLoad as () => void)();
  shown.update(props);
  expect(listOf(shown.tree).stickyHeaderIndices).toEqual([0, 3]);
  onPlatform("ios");
});

test("a row's photo is read as the row draws, by the picker's reader: the chat's own picture on every screen that lists chats (AD5-7)", () => {
  onPlatform("ios");
  const asked: string[] = [];
  const failed: string[] = [];
  const props = picker({
    usePhoto: (key: string) => {
      asked.push(key);
      return key === "aisha"
        ? { photo: "file:///aisha.jpg", onPhotoError: () => failed.push(key) }
        : {};
    },
  });
  const shown = mount(SelectableList, props);
  // The header is entry 0; Aisha's row is the next, Ahmad's after it, with no photo.
  const aisha = itemAt(shown.tree, 1);
  const [image] = nodes(aisha, "Image");
  expect(image?.props.source).toEqual({ uri: "file:///aisha.jpg" });
  (image?.props.onError as () => void)();
  expect(failed).toEqual(["aisha"]);
  expect(nodes(itemAt(shown.tree, 2), "Image")).toHaveLength(0);
  // Each row asked for its own chat's photo.
  expect(asked).toContain("aisha");
  expect(asked).toContain("ahmad");
});

test("a pick in the strip draws the same photo as its row: the strip reads it through the picker's reader too (AD5-7)", () => {
  onPlatform("ios");
  const tree = draw(
    SelectableList,
    picker({
      selected: ["aisha"],
      usePhoto: (key: string) =>
        key === "aisha" ? { photo: "file:///aisha.jpg" } : {},
    }),
  );
  const [strip] = nodes(tree, "ScrollView").filter(
    (node: r<Node>) => node.props.horizontal === true,
  );
  const [image] = nodes(strip, "Image");
  expect(image?.props.source).toEqual({ uri: "file:///aisha.jpg" });
});

test("a person's name is set as Chats sets it: a row's title is the number or contact name and the note after it is its own lighter text, while the monogram and the strip keep the whole name (AD5-7)", () => {
  onPlatform("ios");
  const shown = mount(
    SelectableList,
    picker({
      items: [
        {
          key: "ben",
          name: "+1 555-010-0006 ~Ben",
          note: "~Ben",
          subtitle: "WhatsApp",
          group: "#",
        },
      ],
      selected: [],
    }),
  );
  const row = itemAt(shown.tree, 1);
  const note = everyNode(row).find((node) => text(node) === " ~Ben");
  expect(note).toBeDefined();
  expect(styleOf(note!).color).toBe(env.theme.color.text.secondary);
  expect(
    everyNode(row).some((node) => text(node) === "+1 555-010-0006 ~Ben"),
  ).toBe(true);
  // The monogram reads the whole name's letters ("B" from "~Ben"), as the strip's pick does.
  expect(text(row)).toContain("B");
});

test("what the list is doing shows in the rows' place when there are none, else at its end", () => {
  onPlatform("ios");
  const status = { state: "empty", label: "No chats match your search." };
  const empty = draw(SelectableList, picker({ items: [], status }));
  expect(text(draw(() => listOf(empty).ListEmptyComponent, {}))).toContain(
    "No chats match your search.",
  );
  expect(listOf(empty).ListFooterComponent).toBeNull();
  const reading = { state: "loading", label: "Reading more chats" };
  const more = draw(SelectableList, picker({ status: reading }));
  expect(draw(() => listOf(more).ListFooterComponent, {})).not.toBeNull();
});

test("a pick toggles, a single choice replaces, and nothing is added past `max`", () => {
  expect(nextPicks(["a"], "b", undefined)).toEqual(["a", "b"]);
  expect(nextPicks(["a", "b"], "a", undefined)).toEqual(["b"]);
  expect(nextPicks(["a"], "b", 1)).toEqual(["b"]);
  expect(nextPicks(["a", "b"], "c", 2)).toEqual(["a", "b"]);
  expect(nextPicks(["a", "b"], "b", 2)).toEqual(["a"]);
});

const COUNTRIES = [
  { key: "MY", title: "Malaysia", value: "+60" },
  { key: "SG", title: "Singapore", value: "+65" },
];

test("the picker sheet is the sheet's title, the sheet's search field and the choices as radios; a pick calls onChange", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const picked: string[] = [];
    const tree = draw(PickerSheet, {
      open: true,
      onDismiss: noop,
      title: "Country",
      choices: COUNTRIES,
      selected: "MY",
      onChange: (key: string) => picked.push(key),
      search: { value: "", onChange: noop, placeholder: "Search countries" },
      empty: "No countries match your search.",
    });
    expect(text(tree)).toContain("Country");
    expect(
      everyNode(tree).some(
        (node: r<Node>) => node.props.placeholder === "Search countries",
      ),
    ).toBe(true);
    expect(iconNames(itemAt(tree, 0))).toContain("radioOn");
    expect(iconNames(itemAt(tree, 1))).toContain("radioOff");
    expect(text(itemAt(tree, 0))).toContain("+60");
    press(pressable(itemAt(tree, 1), "Singapore"));
    expect(picked).toEqual(["SG"]);
    const none = draw(PickerSheet, {
      open: true,
      onDismiss: noop,
      title: "Country",
      choices: [],
      onChange: noop,
      search: { value: "zz", onChange: noop, placeholder: "Search countries" },
      empty: "No countries match your search.",
    });
    expect(text(draw(() => listOf(none).ListEmptyComponent, {}))).toContain(
      "No countries match your search.",
    );
  }
  onPlatform("ios");
});

const PickedSheet = await load("patterns/PickedSheet.tsx", "PickedSheet");
const pickers = patterns.pickers as {
  pick: (options: r<Record<string, unknown>>) => Promise<string | null>;
};

/** Types into the picker's search field: iOS's React Native input, Android's Material module field. */
function search(tree: unknown, query: string) {
  const field = everyNode(tree).find(
    (node: r<Node>) => node.props.placeholder === "Search countries",
  );
  if (field === undefined) throw new Error("No search field");
  if (typeof field.props.onChangeText === "function")
    (field.props.onChangeText as (text: string) => void)(query);
  else
    (field.props.onQueryChange as (event: unknown) => void)({
      nativeEvent: { query },
    });
}

test("a pick asked through `pickers` draws in the host beside the form, searches by any of a choice's words, and resolves with the key or null", async () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const host = mount(PickedSheet, {});
    expect(nodes(host.tree, "FlashList")).toEqual([]);
    host.flush();
    const options = {
      title: "Country",
      choices: COUNTRIES,
      selected: "MY",
      placeholder: "Search countries",
      empty: "No countries match your search.",
    };
    const asked = pickers.pick(options);
    host.update({});
    expect(text(host.tree)).toContain("Country");
    expect(listOf(host.tree).data).toEqual(COUNTRIES);
    search(host.tree, "+65");
    host.update({});
    expect(listOf(host.tree).data).toEqual([COUNTRIES[1]]);
    press(pressable(itemAt(host.tree, 0), "Singapore"));
    expect(await asked).toBe("SG");
    host.update({});
    expect(nodes(host.tree, "FlashList")).toEqual([]);
    const dismissed = pickers.pick(options);
    host.update({});
    const sheet = everyNode(host.tree).find(
      (node: r<Node>) =>
        typeof node.props.onDismissRequest === "function" ||
        typeof node.props.onIsPresentedChange === "function",
    );
    if (sheet?.props.onDismissRequest !== undefined)
      (sheet.props.onDismissRequest as () => void)();
    else (sheet?.props.onIsPresentedChange as (open: boolean) => void)(false);
    expect(await dismissed).toBeNull();
    host.unmount();
  }
  onPlatform("ios");
});

test("in a flow, a callout takes the empty strip's place (R3-41) and stays under the picks (AD4-16); the strip keeps the picks a search leaves out", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const callout = {
      tone: "info",
      body: "No chats selected yet. Pick at least one to continue.",
    };
    const none = draw(SelectableList, picker({ selected: [], callout }));
    expect(text(none)).toContain("Pick at least one to continue.");
    expect(text(none)).not.toContain("Chats you pick show here.");
    const some = draw(SelectableList, picker({ callout }));
    // One component in both states: the callout stays, under the strip of picks.
    expect(text(some)).toContain("Pick at least one to continue.");
    expect(text(some).indexOf("Ben")).toBeGreaterThan(-1);
    expect(text(some).indexOf("Ben")).toBeLessThan(
      text(some).indexOf("Pick at least one to continue."),
    );
    // A search narrowed the list to Ben; Aisha, picked, stays in the strip.
    const narrowed = draw(
      SelectableList,
      picker({
        items: [CHATS[2]],
        selected: ["aisha", "ben"],
        picked: [CHATS[0], CHATS[2]],
      }),
    );
    const removes = everyNode(narrowed)
      .map((node: r<Node>) => node.props.accessibilityLabel)
      .filter((label: unknown) => String(label).startsWith("Remove"));
    expect(removes).toEqual(["Remove Aisha Rahman", "Remove Ben Ong"]);
  }
  onPlatform("ios");
});

test("a long list by letter has its letter control in the list's right margin above the bottom action (AD0-41): iOS's A–Z index, Android's fast scroller (AD0-102), whose drag shows the letter under it", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const letters = ["A", "B", "C", "#"];
    const mounted = mount(SelectableList, picker({ index: letters }));
    const strip = () =>
      everyNode(mounted.tree).find(
        (node: r<Node>) => node.props.accessibilityLabel === "Jump to letter",
      )!;
    expect(strip()).toBeDefined();
    // Laid over the list's right edge, never in a column that pulls the rows in.
    const over = everyNode(mounted.tree).find(
      (node: r<Node>) =>
        styleOf(node).position === "absolute" &&
        styleOf(node).right === 0 &&
        everyNode(node).includes(strip()),
    );
    expect(over).toBeDefined();
    expect(nodes(over, "FlashList")).toHaveLength(0);
    if (kind === "ios") expect(text(strip())).toBe("ABC#");
    else {
      // No column of letters: a thumb, and while it is dragged the bubble with the letter under it.
      expect(text(strip())).toBe("");
      const handler = (name: string) =>
        strip().props[name] as (event?: unknown) => unknown;
      handler("onLayout")({ nativeEvent: { layout: { height: 300 } } });
      mounted.update(picker({ index: letters }));
      handler("onPanResponderGrant")({ nativeEvent: { locationY: 300 } });
      mounted.update(picker({ index: letters }));
      expect(text(strip())).toBe("B");
      handler("onPanResponderRelease")();
      mounted.update(picker({ index: letters }));
      expect(text(strip())).toBe("");
    }
    expect(
      everyNode(draw(SelectableList, picker({ index: letters, items: [] })))
        .map((node: r<Node>) => node.props.accessibilityLabel)
        .includes("Jump to letter"),
    ).toBe(false);
  }
  const entries = entriesOf([
    ...CHATS,
    { key: "zed", name: "Zed", group: "Z" },
    { key: "1", name: "123", group: "#" },
  ]);
  // Headers: A at 0, B at 3, Z at 5, # at 7.
  expect(jumpIndex(entries, "A")).toBe(0);
  expect(jumpIndex(entries, "C")).toBe(5);
  expect(jumpIndex(entries, "#")).toBe(7);
  expect(jumpIndex([], "A")).toBeNull();
  // The fast scroller's share of the list: its entry, and the letter it sits under.
  expect(shareIndex(entries, 0)).toBe(0);
  expect(shareIndex(entries, 1)).toBe(entries.length - 1);
  expect(shareLetter(entries, 1)).toBe("#");
  expect(shareLetter(entries, 0.5)).toBe("B");
  expect(shareLetter([], 0.5)).toBeNull();
  onPlatform("ios");
});
