import { expect, test } from "bun:test";
import {
  createElement,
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
  themeOf,
  useThemeKind,
  type Node,
} from "./ui.support";

// The virtualised row renderer's contract (ui-library.md §7.3, §9.4): `Row`
// draws each density from the list roles, places the choice mark per §0 R-5,
// takes its segment from its section (one segment model), and shows its
// swipe actions to a swipe and to a screen reader. Rules, not looks.

const Row = await load("lists/Row.tsx", "Row");
const ListSection = await load("lists/ListSection.tsx", "ListSection");
const Surface = await load("primitives/Surface.tsx", "Surface");
const SelectionMark = await load("lists/SelectionMark.tsx", "SelectionMark");
const ListStatus = await load("lists/ListStatus.tsx", "ListStatus");
const EmptyState = await load("lists/EmptyState.tsx", "EmptyState");
const { rowMetrics } =
  (await import("../../../packages/client/messenger/src/ui/theme/rows")) as {
    rowMetrics: (
      theme: unknown,
      density: string,
      options: r<{ lines: number; leading: string | undefined }>,
      width: number,
    ) => { minHeight: number; separatorInset: number };
  };

const noop = () => undefined;
const PLATFORMS = ["ios", "android"] as const;

function onPlatform(kind: "ios" | "android" | "ios-dark" | "android-dark") {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
}

/** The row's body: the view that holds its line of content. */
function bodyOf(tree: unknown): Node {
  const body = nodes(tree, "View").find(
    (node: r<Node>) => styleOf(node).minHeight !== undefined,
  );
  if (body === undefined) throw new Error("No row body");
  return body;
}

test("each density draws at its role's least height on both platforms, taller with a second line", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    for (const density of ["chat", "contact", "setting"]) {
      for (const subtitle of [undefined, "Second line"]) {
        const tree = draw(Row, {
          density,
          title: "Aisha",
          ...(subtitle === undefined ? {} : { subtitle }),
          leading: { kind: "avatar", name: "Aisha" },
        });
        const metrics = rowMetrics(
          env.theme,
          density,
          { lines: subtitle === undefined ? 1 : 2, leading: "avatar" },
          env.window.width,
        );
        expect({
          kind,
          density,
          subtitle,
          height: styleOf(bodyOf(tree)).minHeight,
        }).toEqual({
          kind,
          density,
          subtitle,
          height: metrics.minHeight,
        });
      }
    }
  }
  onPlatform("ios");
});

test("a chat row draws the chat-row avatar and a person's or setting row the list avatar", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const sizes = env.theme.size.avatar;
    const widths = (density: string) =>
      everyNode(
        draw(Row, {
          density,
          title: "Family",
          leading: { kind: "avatar", name: "Family" },
        }),
      ).map((node: r<Node>) => styleOf(node).width);
    expect(widths("chat")).toContain(sizes.chatRow);
    expect(widths("contact")).toContain(sizes.list);
    expect(widths("contact")).not.toContain(sizes.chatRow);
  }
  onPlatform("ios");
});

test("a Space leads a row with its icon at the avatar's size", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const tree = draw(Row, {
      density: "setting",
      title: "Family",
      leading: {
        kind: "space",
        name: "Family",
        look: { icon: "home", tone: 1 },
      },
    });
    expect(iconNames(tree)).toContain("home");
    expect(
      everyNode(tree).map((node: r<Node>) => styleOf(node).width),
    ).toContain(env.theme.size.avatar.list);
  }
  onPlatform("ios");
});

test("a chat row shows its time on the title's line and its count on the preview's, and says the time", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const tree = draw(Row, {
      density: "chat",
      title: "Family",
      subtitle: "See you at 8",
      lines: 2,
      meta: { time: "09:41", badge: 2 },
      onPress: noop,
    });
    expect(text(tree)).toContain("Family09:41");
    expect(text(tree)).toContain("See you at 82");
    expect(pressable(tree, "Family, See you at 8, 09:41")).toBeDefined();
  }
  onPlatform("ios");
});

test("a chat row keeps a note after its name in the quiet tone, sets a group's sender apart in the preview, and tints its time while it has unread messages", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const chat = (badge: number) =>
      draw(Row, {
        density: "chat",
        title: "+1 555-010-0006",
        titleNote: "~Ben",
        subtitle: "Thanks",
        subtitleLead: "Wei Jie",
        meta: { time: "09:41", badge },
        onPress: noop,
      });
    const tree = chat(2);
    const texts = nodes(tree, "Text");
    const note = texts.find((node: r<Node>) => text(node) === " ~Ben")!;
    expect(styleOf(note).color).toBe(env.theme.color.text.secondary);
    const lead = texts.find((node: r<Node>) => text(node) === "Wei Jie: ")!;
    expect(styleOf(lead).color).toBe(
      kind === "ios"
        ? env.theme.color.text.primary
        : env.theme.color.text.secondary,
    );
    const time = (row: unknown) =>
      nodes(row, "Text").find((node: r<Node>) => text(node) === "09:41")!;
    expect(styleOf(time(tree)).color).toBe(env.theme.color.text.primary);
    expect(styleOf(time(chat(0))).color).toBe(env.theme.color.text.secondary);
  }
  onPlatform("ios");
});

test("Android's chat row is M3's 72 dp list item: the 56 dp avatar 8 dp from its top and bottom", () => {
  onPlatform("android");
  const body = bodyOf(
    draw(Row, {
      density: "chat",
      title: "Mum",
      subtitle: "Bring the kids too",
      leading: { kind: "avatar", name: "Mum" },
      onPress: noop,
    }),
  );
  expect(styleOf(body)).toMatchObject({ minHeight: 72, paddingVertical: 8 });
  expect(env.theme.size.avatar.chatRow).toBe(56);
  onPlatform("ios");
});

test("§0 R-5, R-12: the mark leads the row on both platforms: a radio, iOS's round check or Android's checkbox (AD0-59)", () => {
  const order = (kind: "single" | "multi", selected: boolean) => {
    const tree = draw(Row, {
      density: "contact",
      title: "Ben",
      selection: { kind, selected },
      trailing: { kind: "chevron" },
      onPress: noop,
    });
    return iconNames(tree);
  };
  onPlatform("ios");
  expect(order("single", true)).toEqual(["radioOn", "forward"]);
  expect(order("single", false)).toEqual(["radioOff", "forward"]);
  expect(order("multi", true)).toEqual(["checkCircle", "forward"]);
  expect(order("multi", false)).toEqual(["radioOff", "forward"]);
  onPlatform("android");
  expect(order("single", true)).toEqual(["radioOn", "forward"]);
  // A ticked Android checkbox is Compose's filled box with its check, as the native row draws it; it leads (AD0-59).
  expect(order("multi", true)).toEqual(["check", "forward"]);
  expect(order("multi", false)).toEqual(["checkboxOff", "forward"]);
  onPlatform("ios");
});

test("a row that is a choice reads as a radio or a checkbox with its state", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    for (const [choice, role] of [
      ["single", "radio"],
      ["multi", "checkbox"],
    ] as const) {
      const tree = draw(Row, {
        density: "contact",
        title: "Ben",
        selection: { kind: choice, selected: true },
        onPress: noop,
      });
      const row = pressable(tree, "Ben");
      expect({
        role: row.props.accessibilityRole,
        state: row.props.accessibilityState,
      }).toMatchObject({
        role,
        state: { checked: true },
      });
    }
  }
  onPlatform("ios");
});

test("a section gives each row its place: one group of segments, joined by inset hairlines on iOS and 2 dp apart on Android", () => {
  const rows = ["Aisha", "Ben", "Chen"].map((title: string) =>
    createElement(Row, {
      key: title,
      density: "contact",
      title,
      onPress: noop,
    }),
  );
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const theme = env.theme;
    const tree = draw(ListSection, {
      title: "Recent",
      footer: "Last week.",
      children: rows,
    });
    const segments = nodes(tree, "View").filter(
      (node: r<Node>) => styleOf(node).marginHorizontal !== undefined,
    );
    expect(segments.length).toBe(3);
    // The segment's margin is on its outer view; the fill and the corners on the view inside it.
    const [first, middle, last] = segments.map((segment: r<Node>) => ({
      ...styleOf(segment),
      ...styleOf(nodes(segment, "View")[1]!),
    }));
    // Rows that touch (iOS) are each snapped to whole pixels alone: all but the last carry their fill one hairline (1 in the rig) under them, so no pixel row of the page shows between two.
    const strips = segments.map(
      (segment: r<Node>) =>
        nodes(segment, "View").filter(
          (node: r<Node>) => styleOf(node).bottom === -1,
        ).length,
    );
    expect({ kind, strips }).toEqual({
      kind,
      strips: kind === "ios" ? [1, 1, 0] : [0, 0, 0],
    });
    expect(first).toMatchObject({
      backgroundColor: theme.color.surface.screen.raised,
      borderTopLeftRadius: theme.radius.segmentOuter,
      borderBottomLeftRadius: theme.radius.segmentInner,
      marginBottom: theme.layout.segmentGap,
    });
    expect(middle).toMatchObject({
      borderTopLeftRadius: theme.radius.segmentInner,
    });
    expect(last).toMatchObject({
      borderBottomLeftRadius: theme.radius.segmentOuter,
      marginBottom: 0,
    });
    const hairlines = nodes(tree, "View").filter(
      (node: r<Node>) =>
        styleOf(node).backgroundColor === theme.color.line.separator,
    );
    expect({ kind, hairlines: hairlines.length }).toEqual({
      kind,
      hairlines: kind === "ios" ? 2 : 0,
    });
    expect(text(tree)).toContain("Recent");
    expect(text(tree)).toContain("Last week.");
  }
  onPlatform("ios");
});

test("a grouped row's avatar has its network badge cut out of it, and no ring is painted in the group's or the page's colour round the badge (N3)", () => {
  for (const kind of ["ios-dark", "android-dark"] as const) {
    useThemeKind(kind);
    const theme = env.theme;
    // On a page of the base tone, as a screen draws it.
    const tree = draw(Surface, {
      level: "base",
      children: createElement(ListSection, {
        title: "Chats",
        children: [
          createElement(Row, {
            key: "a",
            density: "contact",
            title: "Aisha",
            leading: { kind: "avatar", name: "Aisha", badge: "whatsapp" },
            onPress: noop,
          }),
        ],
      }),
    });
    const painted = (fill: unknown) =>
      nodes(tree, "View").filter(
        (node: r<Node>) =>
          styleOf(node).borderRadius === theme.radius.control &&
          styleOf(node).backgroundColor === fill,
      );
    expect(painted(theme.color.surface.screen.raised)).toEqual([]);
    expect(painted(theme.color.surface.screen.base)).toEqual([]);
    // The face is drawn through a mask with the badge's circle cut out, so the group shows through in every state.
    const [mask] = nodes(tree, "Mask");
    expect(nodes(mask, "Circle")).toHaveLength(1);
  }
  onPlatform("ios");
});

test("a full-bleed row has no group frame; on iOS its hairline starts under the text", () => {
  onPlatform("ios");
  const tree = draw(Row, {
    density: "chat",
    title: "Family",
    leading: { kind: "avatar", name: "Family" },
  });
  const hairline = nodes(tree, "View").find(
    (node: r<Node>) =>
      styleOf(node).backgroundColor === env.theme.color.line.separator,
  );
  const inset = rowMetrics(
    env.theme,
    "chat",
    { lines: 1, leading: "avatar" },
    env.window.width,
  ).separatorInset;
  expect(styleOf(hairline!).left).toBe(inset);
  expect(
    nodes(tree, "View").some(
      (node: r<Node>) => styleOf(node).marginHorizontal !== undefined,
    ),
  ).toBe(false);
});

test("a swipe past half way opens the row onto its actions, destructive last; pressing one runs it; a screen reader has them as actions", () => {
  const ran: string[] = [];
  const swipe = [
    {
      key: "delete",
      label: "Delete",
      icon: "trash",
      tone: "destructive",
      onPress: () => ran.push("delete"),
    },
    {
      key: "read",
      label: "Read",
      icon: "check",
      onPress: () => ran.push("read"),
    },
  ];
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    ran.length = 0;
    env.native.motion.length = 0;
    const row = mount(Row, {
      density: "chat",
      title: "Family",
      swipe,
      onPress: noop,
    });
    const actions = nodes(row.tree, "View").find(
      (node: r<Node>) => node.props.accessibilityActions !== undefined,
    )!;
    expect(actions.props.accessibilityActions).toEqual([
      { name: "read", label: "Read" },
      { name: "delete", label: "Delete" },
    ]);
    (actions.props.onAccessibilityAction as (event: unknown) => void)({
      nativeEvent: { actionName: "delete" },
    });
    expect(ran).toEqual(["delete"]);
    const moving = nodes(row.tree, "Animated.View")[0]!;
    const release = moving.props.onPanResponderRelease as (
      event: unknown,
      move: unknown,
    ) => void;
    release({}, { dx: -400, dy: 0 });
    expect(env.native.motion.at(-1)).toMatch(/^spring -\d+ native$/);
    const buttons = ["Read", "Delete"].map((label: string) =>
      pressable(row.tree, label),
    );
    (buttons[0]!.props.onPress as () => void)();
    expect(ran).toEqual(["delete", "read"]);
    expect(env.native.motion.at(-1)).toBe("spring 0 native");
    expect(styleOf(buttons[1]!).backgroundColor).toBe(
      env.theme.color.status.destructiveFill,
    );
  }
  onPlatform("ios");
});

test("a swipe short of half way or a vertical drag leaves the row closed", () => {
  onPlatform("android");
  env.native.motion.length = 0;
  const row = mount(Row, {
    density: "chat",
    title: "Family",
    swipe: [{ key: "read", label: "Read", icon: "check", onPress: noop }],
  });
  const moving = nodes(row.tree, "Animated.View")[0]!;
  const should = moving.props.onMoveShouldSetPanResponder as (
    event: unknown,
    move: unknown,
  ) => boolean;
  expect(should({}, { dx: 2, dy: 30 })).toBe(false);
  expect(should({}, { dx: -30, dy: 2 })).toBe(true);
  (
    moving.props.onPanResponderRelease as (
      event: unknown,
      move: unknown,
    ) => void
  )({}, { dx: -10, dy: 0 });
  expect(env.native.motion.at(-1)).toBe("spring 0 native");
  onPlatform("ios");
});

test("every Row prop is consumed: trailing kinds, tone, disabled and its own label", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const valueRow = draw(Row, {
      density: "setting",
      title: "Storage",
      trailing: { kind: "value", value: "1.2 GB" },
    });
    expect(text(valueRow)).toContain("1.2 GB");
    const buttonRow = draw(Row, {
      density: "setting",
      title: "iPhone",
      trailing: { kind: "button", label: "Revoke", onPress: noop },
    });
    expect(
      text(buttonRow) +
        JSON.stringify(
          everyNode(buttonRow).map((node) => node.props.label ?? ""),
        ),
    ).toContain("Revoke");
    const off = draw(Row, {
      density: "setting",
      title: "Export",
      disabled: true,
      onPress: noop,
      accessibilityLabel: "Export, off",
    });
    expect(
      pressable(off, "Export, off").props.accessibilityState,
    ).toMatchObject({ disabled: true });
    const loss = draw(Row, {
      density: "setting",
      title: "Delete",
      tone: "destructive",
    });
    expect(
      nodes(loss, "Text").some(
        (node: r<Node>) =>
          styleOf(node).color === env.theme.color.status.destructive,
      ),
    ).toBe(true);
  }
  onPlatform("ios");
});

test("SelectionMark draws R-5's symbol on each platform, quiet when empty or disabled", () => {
  const cases = [
    ["ios", "single", true, "radioOn"],
    ["ios", "multi", true, "checkCircle"],
    ["ios", "multi", false, "radioOff"],
    ["android", "single", false, "radioOff"],
    ["android", "multi", true, "check"],
    ["android", "multi", false, "checkboxOff"],
  ] as const;
  for (const [kind, choice, selected, symbol] of cases) {
    onPlatform(kind);
    expect({
      kind,
      choice,
      selected,
      names: iconNames(draw(SelectionMark, { kind: choice, selected })),
    }).toEqual({
      kind,
      choice,
      selected,
      names: [symbol],
    });
  }
  onPlatform("android");
  const ticked = draw(SelectionMark, { kind: "multi", selected: true });
  expect(
    nodes(ticked, "View").some(
      (node: r<Node>) =>
        styleOf(node).backgroundColor === env.theme.color.accent.fill,
    ),
  ).toBe(true);
  onPlatform("ios");
});

test("ListStatus with more to read offers a quiet button that reads it, for assistive technology", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const read: string[] = [];
    const tree = draw(ListStatus, {
      state: "more",
      label: "More chats",
      onMore: () => read.push("more"),
    });
    (pressable(tree, "More chats").props.onPress as () => void)();
    expect(read).toEqual(["more"]);
  }
  onPlatform("ios");
});

test("ListStatus says what the list is doing, with the shared Try again on a failure", () => {
  let retried = 0;
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const failed = draw(ListStatus, {
      state: "failed",
      label: "Could not read chats.",
      onRetry: () => (retried += 1),
    });
    expect(text(failed)).toContain("Could not read chats.");
    const button =
      nodes(failed, "Pressable").find((node: r<Node>) =>
        text(node).includes("Try again"),
      ) ?? pressable(failed, "Try again");
    (button.props.onPress as () => void)();
    expect(
      text(draw(ListStatus, { state: "empty", label: "No more chats" })),
    ).toContain("No more chats");
  }
  expect(retried).toBe(2);
  onPlatform("ios");
});

test("EmptyState: empty with its action, a failure with the warning symbol by default, loading as the large spinner", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const failed = draw(EmptyState, {
      state: "failed",
      title: "Couldn't read your chats",
      action: { label: "Try again", onPress: noop },
    });
    expect(text(failed)).toContain("Couldn't read your chats");
    const empty = draw(EmptyState, {
      icon: "chats",
      title: "No chats yet",
      body: "Link an app.",
      action: { label: "Link an app", onPress: noop },
    });
    expect(text(empty)).toContain("Link an app.");
    const loading = draw(EmptyState, {
      state: "loading",
      title: "Reading your chats",
    });
    expect(
      JSON.stringify(
        everyNode(loading).map(
          (node: r<Node>) =>
            node.props.accessibilityLabel ?? node.props.label ?? text(node),
        ),
      ),
    ).toContain("Reading your chats");
  }
  onPlatform("ios");
  expect(themeOf("ios")).toBeDefined();
});

test("Android's chat list in selection mode marks a picked chat on its avatar, M3 Expressive's soft burst with a check (AD0-65, ui.md 1.10); iOS leads with the round check", () => {
  const chat = (selected: boolean) =>
    draw(Row, {
      density: "chat",
      title: "Mum",
      leading: { kind: "avatar", name: "Mum" },
      selection: { kind: "multi", selected },
      onPress: noop,
    });
  onPlatform("android");
  const picked = chat(true);
  expect(nodes(picked, "Path")).toHaveLength(1);
  expect(nodes(picked, "Path")[0]?.props.fill).toBe(
    env.theme.color.accent.fill,
  );
  expect(iconNames(picked)).toEqual(["check"]);
  // Not picked: the chat's own avatar, and no checkbox beside it.
  const open = chat(false);
  expect(nodes(open, "Path")).toHaveLength(0);
  expect(iconNames(open)).toEqual([]);
  expect(text(open)).toContain("M");
  onPlatform("ios");
  expect(iconNames(chat(true))).toEqual(["checkCircle"]);
});
