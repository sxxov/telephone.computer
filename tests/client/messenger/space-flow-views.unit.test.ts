import { expect, test } from "bun:test";
import "./ui.support";
import { barButton, call, primary, progress } from "./space-native.support";
import { chatWith, feature, rowsOf } from "./chats.support";
import {
  INDEX_GUTTER,
  INDEX_ROOM,
  rowSegments,
} from "../../../packages/client/messenger/src/features/groups/chooser";
import {
  createElement,
  decorations,
  draw,
  env,
  modifierOf,
  mount,
  nodes,
  pressable,
  pressedStyle,
  render,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
  logos,
} from "./ui.support";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { restoreText } from "../../../packages/client/messenger/src/features/groups/plans";

// The screens of the new Space flow (ui.md 3.9, C132), drawn on each platform:
// what each step shows under the native bar, which control goes where, and when
// its primary button waits. The views are render-only; the screens' hooks feed them.

const flow = "groups/components/flow";
const FlowStack = await feature(`${flow}/FlowStack.tsx`, "FlowStack");
const WelcomeView = await feature(`${flow}/WelcomeView.tsx`, "WelcomeView");
const SpaceIllustration = await feature(
  `${flow}/SpaceIllustration.tsx`,
  "SpaceIllustration",
);
const ChooseChatsView = await feature(
  `${flow}/ChooseChatsView.tsx`,
  "ChooseChatsView",
);
const SelectAllRow = await feature(`${flow}/ChooserParts.tsx`, "SelectAllRow");
const ChooserEmpty = await feature(`${flow}/ChooserParts.tsx`, "ChooserEmpty");
const ReadingFooter = await feature(
  `${flow}/ChooserParts.tsx`,
  "ReadingFooter",
);
const ChooserItemView = await feature(
  `${flow}/ChooserItemView.tsx`,
  "ChooserItemView",
);
const ChooserList = await feature(`${flow}/ChooserList.tsx`, "ChooserList");
const DetailsView = await feature(`${flow}/DetailsView.tsx`, "DetailsView");
const InviteView = await feature(`${flow}/InviteView.tsx`, "InviteView");

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];

test("the flow's stack declares each step's bar once: a large title, transparent over a list and opaque above a form", () => {
  useThemeKind("ios");
  const screens = nodes(draw(FlowStack, {}), "Stack.Screen");
  expect(screens.map((screen) => screen.props.name)).toEqual([
    "index",
    "chats",
    "details",
    "invite",
    "plan",
    "plans",
    "gift",
  ]);
  const options = (name: string) =>
    screens.find((screen) => screen.props.name === name)?.props
      .options as Record<string, unknown>;
  expect(options("index")).toMatchObject({
    title: "Create a Space",
    headerLargeTitleEnabled: true,
    headerTransparent: true,
  });
  expect(options("gift")).toMatchObject({
    title: "Welcome Gift",
    headerTransparent: true,
  });
  // A native form is its own scroll view, so its bar stays opaque above it.
  for (const name of ["details", "invite", "plan", "plans"]) {
    expect(options(name)).toMatchObject({ headerLargeTitleEnabled: true });
    expect(options(name).headerTransparent).toBeUndefined();
  }
  expect(options("details").title).toBe("Space Details");
  expect(options("chats").title).toBe("Choose Chats");
  // The stack shares the shell's options: the system back button and the page colour.
  const [stack] = nodes(draw(FlowStack, {}), "Stack");
  expect(stack?.props.screenOptions).toMatchObject({
    headerBackButtonMenuEnabled: true,
  });
  useThemeKind("android");
  const android = nodes(draw(FlowStack, {}), "Stack.Screen");
  // The steps whose page is a grouped list take Google's Settings look: the bar and the page in its colour.
  const grouped = {
    contentStyle: { backgroundColor: env.theme.tokens.backgroundGrouped },
    headerStyle: { backgroundColor: env.theme.tokens.backgroundGrouped },
  };
  expect(android.map((screen) => screen.props.options)).toEqual([
    { title: "Create a Space" },
    { title: "Choose Chats" },
    { title: "Space Details" },
    { title: "Invite Members", ...grouped },
    { title: "Your Space", ...grouped },
    { title: "All Plans", ...grouped },
    { title: "Welcome Gift" },
  ]);
});

test("the steps go on by pushing the next route of the nested stack, and Close leaves for Chats; going back is the native stack's", async () => {
  const useFlowNavigation = (await feature(
    "groups/hooks/useFlowNavigation.ts",
    "useFlowNavigation",
  )) as unknown as (step: string) => { next: () => void; leave: () => void };
  const navigate = (step: string) => {
    const hold: { nav?: { next: () => void; leave: () => void } } = {};
    draw(() => {
      hold.nav = useFlowNavigation(step);
      return null;
    }, {});
    return hold.nav!;
  };
  env.native.routes.length = 0;
  for (const step of ["welcome", "chats", "details", "invite"])
    navigate(step).next();
  // The last step has nowhere further to go.
  navigate("plan").next();
  expect(env.native.routes).toEqual([
    "push /groups/new/chats",
    "push /groups/new/details",
    "push /groups/new/invite",
    "push /groups/new/plan",
  ]);
  // Leaving dismisses the whole sheet to Chats, wherever it was opened from.
  env.native.routes.length = 0;
  navigate("welcome").leave();
  expect(env.native.routes).toEqual(["dismissTo /chats"]);
  // Back is not the app's: no step hides the system back button or its swipe, and only the welcome has a Close.
  useThemeKind("ios");
  const options = nodes(draw(FlowStack, {}), "Stack.Screen").map(
    (screen) => screen.props.options as Record<string, unknown>,
  );
  for (const option of options) {
    expect(option.headerBackVisible).toBeUndefined();
    expect(option.gestureEnabled).toBeUndefined();
  }
});

test("the welcome shows the Space's three benefits under the native title, Close in the bar and Continue as the bottom action", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const tree = draw(WelcomeView, {
      onClose: () => pressed.push("close"),
      onContinue: () => pressed.push("continue"),
    });
    // The title "Create a Space" is the bar's: the page draws none of its own.
    expect(text(tree)).not.toContain("Create a Space");
    for (const line of [
      "Share memories with family or teammates",
      "Better reply suggestions from what your Space knows",
      "Only memories are kept, never your messages",
    ])
      expect(text(tree)).toContain(line);
    expect(text(tree)).not.toMatch(/workspace/iu);
    expect(symbols(tree, "people")).toHaveLength(1);
    expect(symbols(tree, "lock")).toHaveLength(1);
    // The scroll view starts below the bar, wherever the bar is.
    expect(
      nodes(tree, "ScrollView")[0]?.props.contentInsetAdjustmentBehavior,
    ).toBe("automatic");
    // Close is the leading bar item.
    const [left] = nodes(tree, "Stack.Toolbar").filter(
      (node) => node.props.placement === "left",
    );
    expect(left).toBeDefined();
    if (kind === "ios") {
      const close = barButton(tree, "Close");
      expect(close.props.icon).toBe(ICONS.close.ios);
      call(close);
    } else pressed.push("close");
    expect(primary(tree).props.accessibilityLabel).toBe("Continue");
    call(primary(tree));
    expect(pressed).toEqual(["close", "continue"]);
    expect(decorations(tree)).toEqual([]);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
  }
});

test("the illustration scales down on a narrow screen instead of overflowing, and a screen reader skips it", () => {
  useThemeKind("ios");
  const wide = draw(SpaceIllustration, {});
  const outer = (tree: unknown) => nodes(tree, "View")[0]!;
  expect(styleOf(outer(wide)).height).toBe(240);
  expect(outer(wide).props.accessibilityElementsHidden).toBe(true);
  env.window.width = 320;
  try {
    const narrow = draw(SpaceIllustration, {});
    const scale = (320 - 32) / 358;
    expect(styleOf(outer(narrow)).height).toBeCloseTo(240 * scale, 5);
    const picture = nodes(narrow, "View")[1]!;
    expect(styleOf(picture)).toMatchObject({ width: 358, height: 240 });
    expect(styleOf(picture).transform).toEqual([{ scale }]);
  } finally {
    env.window.width = 390;
  }
});

const ROWS = rowsOf([
  chatWith(1, 50, { title: "Mum" }),
  chatWith(2, 40, { title: "Tan family" }),
  chatWith(3, 30, { title: "Badminton Sat" }),
]);

function chooseView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    onSearch: (query: string) => calls.push(`search ${query}`),
    pickedCount: 0,
    picked: [],
    onRemove: (row: r<{ chatKey: string }>) =>
      calls.push(`remove ${row.chatKey}`),
    selectAll: createElement("View", { testID: "select-all" }),
    list: (header: unknown) =>
      createElement("View", { testID: "list", children: header }),
    canContinue: false,
    onContinue: () => calls.push("continue"),
    ...extra,
  };
  return { calls, tree: draw(ChooseChatsView, props) };
}

test("Choose Chats: step 1 of 4, the search inline above the list, what picking means with the count, a reserved strip, Select All, and Continue that waits for a chat", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const none = chooseView();
    expect(progress(none.tree, "Step 1 of 4")).toBeDefined();
    expect(text(none.tree)).not.toContain("Choose Chats");
    // No search in the bar (it covered Continue on iOS, DR-02): the field is inline, in the list's header.
    expect(nodes(none.tree, "Stack.SearchBar")).toHaveLength(0);
    // The kit's search field above a picker: iOS's capsule with a text field, the 48 dp Material field on Android.
    if (kind === "ios") {
      const [search] = nodes(none.tree, "TextInput");
      expect(search?.props.placeholder).toBe("Search chats");
      call(search!, "onChangeText", "mum");
    } else {
      const [search] = nodes(none.tree, "SearchFieldView");
      expect(search?.props.placeholder).toBe("Search chats");
      call(search!, "onQueryChange", { nativeEvent: { query: "mum" } });
    }
    expect(none.calls).toEqual(["search mum"]);
    expect(text(none.tree)).toContain(
      "Your Space makes its memories from the chats you pick here. Members see those memories, never the messages.",
    );
    expect(text(none.tree)).toContain(
      "No chats picked yet. Pick at least one to continue.",
    );
    // The strip's row is kept with nothing picked, so the list does not move when the first chat is picked.
    expect(text(none.tree)).toContain("Chats you pick show here.");
    // The search sits right above Select All and the chats, under the words and the strip (c9547f40).
    const order = JSON.stringify(none.tree);
    const searchAt = order.indexOf('"placeholder":"Search chats"');
    expect(searchAt).toBeGreaterThan(
      order.indexOf("Chats you pick show here."),
    );
    expect(searchAt).toBeGreaterThan(
      order.indexOf("Your Space makes its memories"),
    );
    expect(nodes(none.tree, "FlashList")).toHaveLength(0);
    expect(text(chooseView({ pickedCount: 3 }).tree)).toContain(
      "3 chats picked",
    );
    expect(text(chooseView({ pickedCount: null }).tree)).toContain(
      "Every chat picked, including ones you link later",
    );
    expect(primary(none.tree).props).toMatchObject({
      accessibilityLabel: "Continue",
      disabled: true,
    });
    // The list gets the header: progress, the strip and Select All, in that order.
    const list = nodes(none.tree, "View").find(
      (node) => node.props.testID === "list",
    )!;
    expect(
      nodes(list, "View").some((node) => node.props.testID === "select-all"),
    ).toBe(true);
    const some = chooseView({
      picked: [ROWS[0]!, ROWS[1]!],
      canContinue: true,
    });
    expect(text(some.tree)).not.toContain("Chats you pick show here.");
    const [strip] = nodes(some.tree, "FlashList");
    expect(strip?.props.horizontal).toBe(true);
    const items = strip!.props.data as readonly { chatKey: string }[];
    expect(items).toHaveLength(2);
    const first = render(
      (strip!.props.renderItem as (info: unknown) => unknown)({
        item: items[0],
      }),
    );
    expect(text(first)).toContain("Mum");
    call(
      pressable(first, `Remove ${items[0] === ROWS[0] ? "Mum" : "Tan family"}`),
    );
    expect(some.calls).toEqual([`remove ${ROWS[0]!.chatKey}`]);
    expect(primary(some.tree).props.disabled).toBe(false);
    call(primary(some.tree));
    expect(some.calls.at(-1)).toBe("continue");
  }
});

test("the strip is as tall as its text at the size the person chose, never a fixed box", () => {
  useThemeKind("ios");
  const height = () =>
    styleOf(
      nodes(chooseView({ picked: [ROWS[0]!] }).tree, "FlashList")[0]!.props
        .contentContainerStyle
        ? nodes(chooseView({ picked: [ROWS[0]!] }).tree, "View").find(
            (node) =>
              styleOf(node).height !== undefined &&
              styleOf(node).height !== 0 &&
              nodes(node, "FlashList").length === 1,
          )!
        : ({ props: {} } as Node),
    ).height as number;
  const normal = height();
  env.window.fontScale = 1.4;
  try {
    const large = height();
    expect(large).toBeGreaterThan(normal);
    // The avatar, the gaps, and the caption's line at the chosen scale.
    expect(large - normal).toBeCloseTo(18 * (1.4 - 1), 5);
  } finally {
    env.window.fontScale = 1;
  }
});

test("Select All is a checkbox row, marked as the chats are, that says it includes chats linked later", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ios = kind.startsWith("ios");
    for (const all of [true, false]) {
      const calls: boolean[] = [];
      const tree = draw(SelectAllRow, {
        all,
        onToggle: (next: boolean) => calls.push(next),
      });
      // The row is the checkbox (DR-17, `0218edcd`), no switch.
      const row = pressable(tree, "Select all chats");
      expect(row.props.accessibilityRole).toBe("checkbox");
      expect(row.props.accessibilityState).toEqual({ checked: all });
      expect(nodes(tree, "Switch")).toHaveLength(0);
      expect(nodes(tree, "ComposeSwitch")).toHaveLength(0);
      // The mark: iOS's selection circle leading the label, Material's Checkbox at the end on Android.
      if (ios) {
        expect(symbols(tree, "checkCircle")).toHaveLength(all ? 1 : 0);
        expect(symbols(tree, "radioOff")).toHaveLength(all ? 0 : 1);
      } else {
        const [box] = nodes(tree, "Checkbox");
        expect(box?.props.value).toBe(all);
      }
      call(row);
      expect(calls).toEqual([!all]);
      expect(text(tree)).toContain(
        "Includes every chat on this phone, and chats you link later",
      );
    }
  }
});

test("a letter is a header, and a chat is a row with the platform's mark: the selection circle on iOS, Material's checkbox on Android", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ios = kind === "ios";
    const toggled: string[] = [];
    const props = {
      isSelected: (chatKey: string) => chatKey === ROWS[1]!.chatKey,
      disabled: false,
      onToggle: (row: r<{ chatKey: string }>) => toggled.push(row.chatKey),
    };
    const letter = draw(ChooserItemView, {
      ...props,
      item: { kind: "letter", key: "letter:T", letter: "T" },
    });
    expect(text(letter)).toBe("T");
    expect(
      nodes(letter, "Text").find((node) => text(node) === "T")?.props
        .accessibilityRole,
    ).toBe("header");
    const family = draw(ChooserItemView, {
      ...props,
      item: { kind: "row", key: "k1", row: ROWS[1]! },
    });
    const row = pressable(family, "Tan family, WhatsApp");
    expect(row.props.accessibilityRole).toBe("checkbox");
    expect(row.props.accessibilityState).toEqual({
      disabled: false,
      checked: true,
    });
    // The mark is the platform's own (DR-17, `88856b49`): iOS's selection circle at the row's leading edge,
    // Material's Checkbox at its end on Android. It is decoration, and the row carries the checkbox role.
    expect(symbols(family, "checkCircle")).toHaveLength(ios ? 1 : 0);
    expect(symbols(family, "radioOff")).toHaveLength(0);
    expect(nodes(family, "Checkbox").map((box) => box.props.value)).toEqual(
      ios ? [] : [true],
    );
    // iOS: the circle leads the row, before the avatar, as in a list in multi-select.
    if (ios)
      expect(nodes(row, "SymbolView")[0]?.props.name).toBe(ICONS.checkCircle);
    // The source's badge sits on the avatar; the row is at least as tall as a two-line row.
    expect(logos(family)).toEqual(["whatsapp"]);
    expect(styleOf(row).minHeight).toBe(env.theme.size.rowTall);
    // The mark at the end keeps clear of the A–Z index down the trailing edge (DR-02 found them overlapping):
    // inside the row on iOS; on Android the row's segment ends where the index's gutter starts.
    if (ios)
      expect(styleOf(row).paddingRight).toBe(env.theme.space.sm + INDEX_ROOM);
    else {
      const segment = nodes(family, "View").find(
        (node) => styleOf(node).marginRight === INDEX_GUTTER,
      );
      expect(styleOf(segment!)).toMatchObject({
        marginLeft: 16,
        backgroundColor: env.theme.tokens.card,
        borderTopLeftRadius: 16,
        borderBottomLeftRadius: 16,
        overflow: "hidden",
      });
      // M3's two-line item: 16 dp sides, the avatar 12 dp from the text, the name in titleMedium.
      expect(styleOf(row)).toMatchObject({ paddingHorizontal: 16, gap: 12 });
      expect(
        nodes(family, "Text").find((node) => text(node) === "Tan family")?.props
          .style,
      ).toContainEqual(expect.objectContaining({ fontWeight: "500" }));
    }
    // Press feedback: the highlight behind the row on iOS, the ripple on Android.
    if (ios)
      expect(pressedStyle(row).backgroundColor).toBe(env.theme.tokens.pressed);
    else
      expect(row.props.android_ripple).toEqual({
        color: env.theme.tokens.pressed,
      });
    call(row);
    expect(toggled).toEqual([ROWS[1]!.chatKey]);
    const mum = draw(ChooserItemView, {
      ...props,
      item: { kind: "row", key: "k2", row: ROWS[0]! },
    });
    expect(pressable(mum, "Mum, WhatsApp").props.accessibilityState).toEqual({
      disabled: false,
      checked: false,
    });
    expect(symbols(mum, "checkCircle")).toHaveLength(0);
    expect(symbols(mum, "radioOff")).toHaveLength(ios ? 1 : 0);
    expect(nodes(mum, "Checkbox").map((box) => box.props.value)).toEqual(
      ios ? [] : [false],
    );
    const locked = draw(ChooserItemView, {
      ...props,
      disabled: true,
      item: { kind: "row", key: "k2", row: ROWS[0]! },
    });
    expect(pressable(locked, "Mum, WhatsApp").props.disabled).toBe(true);
    expect(decorations(family)).toEqual([]);
  }
});

test("the chooser's list starts below the bar; both platforms have the draggable A–Z index (Android also sticks its letters), and rows keep clear of it", () => {
  const items = [
    { kind: "letter", key: "letter:B", letter: "B" },
    { kind: "row", key: "r1", row: ROWS[2]! },
    { kind: "letter", key: "letter:M", letter: "M" },
    { kind: "row", key: "r2", row: ROWS[0]! },
  ];
  const props = {
    header: createElement("View", { testID: "header" }),
    items,
    isSelected: () => false,
    onToggle: noop,
    empty: "nothing",
    footer: null,
    bottomInset: 120,
  };
  useThemeKind("ios");
  const ios = draw(ChooserList, props);
  const [list] = nodes(ios, "FlashList");
  expect(list?.props.contentInsetAdjustmentBehavior).toBe("automatic");
  expect(list?.props.stickyHeaderIndices).toBeUndefined();
  expect(list?.props.contentContainerStyle).toEqual({ paddingBottom: 120 });
  expect((list?.props.getItemType as (item: unknown) => string)(items[0])).toBe(
    "letter",
  );
  // The index is the letters' strip; scrubbing it scrolls the list to the first letter at or after it.
  const strip = nodes(ios, "View").find(
    (node) => node.props.accessibilityLabel === "Jump to letter",
  );
  expect(strip).toBeDefined();
  expect(text(strip)).toContain("A");
  useThemeKind("android");
  const android = mount(ChooserList, props);
  const androidList = () => nodes(android.tree, "FlashList")[0];
  // The sticky letters wait for the list's first layout: FlashList's StickyHeaders throws before it has one.
  expect(androidList()?.props.stickyHeaderIndices).toBeUndefined();
  (androidList()?.props.onLoad as () => void)();
  android.flush();
  expect(androidList()?.props.stickyHeaderIndices).toEqual([0, 2]);
  expect(
    nodes(android.tree, "View").find(
      (node) => node.props.accessibilityLabel === "Jump to letter",
    ),
  ).toBeDefined();
  // With no chats there are no letters to jump to, so no index.
  useThemeKind("ios");
  expect(
    nodes(draw(ChooserList, { ...props, items: [] }), "View").find(
      (node) => node.props.accessibilityLabel === "Jump to letter",
    ),
  ).toBeUndefined();
});

test("while the rest of the chats are read the list says so, an empty list says why, and a failed page offers to try again", () => {
  useThemeKind("ios");
  const retried: string[] = [];
  expect(text(draw(ReadingFooter, { reading: "done", onRetry: noop }))).toBe(
    "",
  );
  const reading = draw(ReadingFooter, { reading: "reading", onRetry: noop });
  expect(text(reading)).toBe("Reading more chats…");
  expect(
    nodes(reading, "View").some(
      (node) => node.props.accessibilityRole === "progressbar",
    ),
  ).toBe(true);
  const failed = draw(ReadingFooter, {
    reading: "failed",
    onRetry: () => retried.push("retry"),
  });
  call(pressable(failed, "Could not read all chats. Try again"));
  expect(retried).toEqual(["retry"]);
  expect(text(draw(ChooserEmpty, { reading: "reading", query: "" }))).toBe(
    "Reading your chats…",
  );
  expect(text(draw(ChooserEmpty, { reading: "done", query: "" }))).toBe(
    "No chats on this phone yet.",
  );
  expect(text(draw(ChooserEmpty, { reading: "done", query: "tan" }))).toBe(
    "No chats match your search.",
  );
});
