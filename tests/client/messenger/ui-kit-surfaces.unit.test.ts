import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";
import "./ui-list.support";

// The kit's rule that a raised surface is lighter than what it sits on (§0
// R-1), wherever it sits (UL-22): rows, form rows, callouts and the memory
// row take their fill from the surface around them (`SurfaceContext`), so a
// group in a dark sheet stays lighter than the sheet; the catalogue's pages
// publish the page they draw on. With the grouped list, the list header and
// footer, Row's marked words, Text's struck words and Sheet's groups.

const { SurfaceContext } =
  (await import("../../../packages/client/messenger/src/ui/primitives/surfaceContext")) as {
    SurfaceContext: unknown;
  };
const Row = await load("lists/Row.tsx", "Row");
const FormSection = await load("lists/FormSection.tsx", "FormSection");
const FormRow = await load("lists/FormRow.tsx", "FormRow");
const Callout = await load("feedback/Callout.tsx", "Callout");
const ChoiceCard = await load("patterns/ChoiceCard.tsx", "ChoiceCard");
const Surface = await load("primitives/Surface.tsx", "Surface");
const Text = await load("primitives/Text.tsx", "Text");
const GroupedList = await load("lists/GroupedList.tsx", "GroupedList");
const ListHeader = await load("lists/ListSection.tsx", "ListHeader");
const ListFooter = await load("lists/ListSection.tsx", "ListFooter");
const Sheet = await load("overlays/Sheet.tsx", "Sheet");
const MemoryRow = await load("domain/memories/MemoryRow.tsx", "MemoryRow");
const PageScroll = await load("catalogue/Demo.tsx", "PageScroll");
const OnGroupedPage = await load("catalogue/Demo.tsx", "OnGroupedPage");
const SheetScreen = await load("screens/SheetScreen.tsx", "SheetScreen");

const KINDS: readonly ThemeKind[] = [
  "ios",
  "ios-dark",
  "android",
  "android-dark",
];
const ONE = { index: 0, count: 1 };

/** What a component draws on a surface of this level and context. */
function on(
  level: "base" | "raised",
  context: "modal" | undefined,
  child: unknown,
) {
  return draw(Surface, {
    level,
    ...(context === undefined ? {} : { context }),
    children: child,
  });
}

const fills = (tree: unknown) =>
  everyNode(tree)
    .map((node) => styleOf(node).backgroundColor)
    .filter((fill) => fill !== undefined);

test("a grouped row is the raised step of the surface it sits on: the page's, a sheet's, or one more step inside a raised card", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const row = createElement(Row, {
      density: "setting",
      title: "Notifications",
      segment: ONE,
    });
    expect(fills(on("base", undefined, row))).toEqual([
      surface.screen.base,
      surface.screen.raised,
    ]);
    expect(fills(on("base", "modal", row))).toEqual([
      surface.modal.base,
      surface.modal.raised,
    ]);
    expect(fills(on("raised", undefined, row))[1]).toEqual(
      surface.modal.raised,
    );
  }
});

test("a full-bleed row lies on a sheet; on a screen it is the iOS plain page and Android's raised list container", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const row = createElement(Row, { density: "setting", title: "Ben" });
    expect(fills(on("base", "modal", row))[1]).toEqual(surface.modal.base);
    expect(fills(draw(Row, { density: "setting", title: "Ben" }))[0]).toEqual(
      env.theme.platform === "ios" ? surface.plain : surface.screen.raised,
    );
  }
});

test("a native form group takes the raised step of the surface around it, so a form in a sheet is lighter than the sheet", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const section = createElement(FormSection, {
      children: createElement(FormRow, { title: "Delete" }),
    });
    const [onPage] = nodes(on("base", undefined, section), "Section");
    expect(modifierOf(onPage!, "listRowBackground").color).toEqual(
      surface.screen.raised,
    );
    const [inSheet] = nodes(on("base", "modal", section), "Section");
    expect(modifierOf(inSheet!, "listRowBackground").color).toEqual(
      surface.modal.raised,
    );
  }
});

test("a callout is raised on a page, and on something already raised takes the inset tone so it still shows as a card", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const callout = createElement(Callout, { body: "Older messages arrive." });
    expect(fills(on("base", undefined, callout))[1]).toEqual(
      surface.screen.raised,
    );
    expect(fills(on("raised", undefined, callout))[1]).toEqual(
      surface.screen.inset,
    );
  }
});

test("on the iOS plain page in light nothing is lighter than the white, so a raised surface takes the inset tone; on the black one in dark, and on Android's plain page (the page), it stays raised (AD0-64)", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const plain = { scope: "screen", level: "base", fill: surface.plain };
    const tree = draw(
      () =>
        createElement(SurfaceContext, {
          value: plain,
          children: createElement(Callout, { body: "Opening connections" }),
        }),
      {},
    );
    expect(fills(tree)[0]).toEqual(
      kind === "ios" ? surface.screen.inset : surface.screen.raised,
    );
    // On the page itself a raised surface is still raised, on both platforms.
    const callout = createElement(Callout, { body: "Older messages arrive." });
    expect(fills(on("base", undefined, callout))[1]).toEqual(
      surface.screen.raised,
    );
  }
});

test("a choice card on a grouped page is the raised step in both looks on both platforms, lighter than the page and never the inset grey whose direction flips; chosen or not it has one fill (T14, C147-2)", () => {
  const cardFill = (kind: ThemeKind, selected: boolean) => {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const tree = draw(
      () =>
        createElement(SurfaceContext, {
          value: { scope: "screen", level: "base", fill: surface.screen.base },
          children: createElement(ChoiceCard, {
            title: "Space",
            icon: "space",
            price: "RM 19.90 a month",
            bullets: ["Up to 10 members"],
            selected,
            onPress: () => undefined,
          }),
        }),
      {},
    );
    const card = everyNode(tree).find(
      (node) =>
        node.type === "View" &&
        styleOf(node).borderRadius === env.theme.radius.card,
    );
    return styleOf(card!).backgroundColor;
  };
  for (const kind of KINDS) {
    const { surface } = (useThemeKind(kind), env.theme.color);
    expect(cardFill(kind, false)).toEqual(surface.screen.raised);
    // The chosen card is told by its radio and the accent, never by a darker fill.
    expect(cardFill(kind, true)).toEqual(surface.screen.raised);
    expect(cardFill(kind, false)).not.toEqual(surface.screen.inset);
    expect(cardFill(kind, false)).not.toEqual(surface.screen.base);
  }
});

test("a plain catalogue page that shows a choice card hosts it on the grouped page tone, so the card is raised above its page on iOS in light too", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const tree = draw(
      () =>
        createElement(SurfaceContext, {
          value: { scope: "screen", level: "base", fill: surface.plain },
          children: createElement(OnGroupedPage, {
            children: createElement(ChoiceCard, {
              title: "Team",
              price: "RM 39.90 a month",
              selected: false,
              onPress: () => undefined,
            }),
          }),
        }),
      {},
    );
    const views = everyNode(tree).filter((node) => node.type === "View");
    const host = views.find(
      (node) => styleOf(node).backgroundColor === surface.screen.base,
    );
    const card = views.find(
      (node) => styleOf(node).borderRadius === env.theme.radius.card,
    );
    expect(host).toBeDefined();
    expect(styleOf(card!).backgroundColor).toEqual(surface.screen.raised);
  }
});

test("a catalogue page publishes the plain page it draws on, so a ring or a cut-out resolves to the fill shown", () => {
  useThemeKind("ios");
  const context = SurfaceContext as { _currentValue: { fill: unknown } };
  // What a component inside reads from the surface context while it draws.
  const Probe = () =>
    createElement("View", {
      testID: JSON.stringify(context._currentValue.fill),
    });
  const tree = draw(PageScroll, { children: createElement(Probe, {}) });
  const [probe] = nodes(tree, "View").filter(
    (node) => typeof node.props.testID === "string",
  );
  expect(probe?.props.testID).toBe(
    JSON.stringify(env.theme.color.surface.plain),
  );
  expect(probe?.props.testID).not.toBe(
    JSON.stringify(env.theme.color.surface.screen.base),
  );
  expect(context._currentValue.fill).toBeNull();
});

test("a row's subtitle can mark words (the words a search found) in the strong weight; a screen reader hears the subtitle whole", () => {
  useThemeKind("android");
  const tree = draw(Row, {
    density: "chat",
    title: "Tan family",
    subtitle: [
      { text: "pick up Ah Ma from the " },
      { text: "clinic", marked: true },
      { text: " at 11" },
    ],
    onPress: () => undefined,
  });
  const marked = nodes(tree, "Text").filter((node) => text(node) === "clinic");
  expect(marked).toHaveLength(1);
  expect(styleOf(marked[0]!).fontWeight).toBe(
    env.theme.textStyle.supporting.strong,
  );
  const [press] = nodes(tree, "Pressable");
  expect(press?.props.accessibilityLabel).toBe(
    "Tan family, pick up Ah Ma from the clinic at 11",
  );
});

test("Text can strike its words through, on both platforms", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const struck = draw(Text, {
      textStyle: "body",
      struck: true,
      children: "Court 3",
    });
    expect(styleOf(nodes(struck, "Text")[0]!).textDecorationLine).toBe(
      "line-through",
    );
    const plain = draw(Text, { textStyle: "body", children: "Court 5" });
    expect(styleOf(nodes(plain, "Text")[0]!).textDecorationLine).toBe(
      undefined,
    );
  }
});

test("the grouped list draws its items one by one under its controls, reuses like for like and reads on at its end", () => {
  useThemeKind("ios");
  const read: string[] = [];
  const items = ["h", "a", "b"];
  const tree = draw(GroupedList, {
    items,
    keyOf: (item: string) => item,
    kindOf: (item: string) => (item === "h" ? "header" : "row"),
    renderItem: (item: string) =>
      item === "h"
        ? createElement(ListHeader, { title: "Recent searches", first: true })
        : createElement(Row, {
            density: "setting",
            title: item,
            segment: { index: item === "a" ? 0 : 1, count: 2 },
          }),
    top: createElement(Text, { textStyle: "body", children: "Scope" }),
    onEndReached: () => read.push("more"),
  });
  const [list] = nodes(tree, "FlashList");
  expect(
    items.map((item) =>
      (list?.props.getItemType as (i: string) => string)(item),
    ),
  ).toEqual(["header", "row", "row"]);
  expect(list?.props.keyboardShouldPersistTaps).toBe("handled");
  (list?.props.onEndReached as () => void)();
  expect(read).toEqual(["more"]);
  const said = everyNode(tree).map(text);
  expect(said.indexOf("Scope")).toBeLessThan(said.indexOf("Recent searches"));
  expect(said).toContain("a");
});

test("a list header leaves a group's space above it, except as the list's first; a footer is the group's note", () => {
  useThemeKind("android");
  const first = draw(ListHeader, { title: "Memories", first: true });
  const later = draw(ListHeader, { title: "Memories" });
  expect(styleOf(everyNode(first)[0]!).marginTop).toBe(0);
  expect(styleOf(everyNode(later)[0]!).marginTop).toBe(
    env.theme.layout.section,
  );
  const footer = draw(ListFooter, { text: "Shared memories never include…" });
  expect(everyNode(footer).map(text)).toContain(
    "Shared memories never include…",
  );
});

test("a sheet of groups adds no side margins of its own (its groups keep theirs) and keeps its title in the margins", () => {
  useThemeKind("ios");
  const content = (groups: boolean) =>
    draw(Sheet, {
      open: true,
      onDismiss: () => undefined,
      title: "Memories",
      ...(groups ? { groups: true } : {}),
      children: createElement(Row, {
        density: "setting",
        title: "Ben",
        segment: ONE,
      }),
    });
  const padded = (tree: unknown) =>
    everyNode(tree).filter(
      (node) =>
        (styleOf(node).paddingLeft ?? styleOf(node).paddingStart) !== undefined,
    ).length;
  const plain = content(false);
  const grouped = content(true);
  expect(everyNode(grouped).map(text)).toContain("Memories");
  expect(padded(grouped)).toBeGreaterThan(0);
  // The groups' own margin is all there is at their sides.
  const margins = (tree: unknown) =>
    everyNode(tree)
      .map((node) => styleOf(node).marginHorizontal)
      .filter((margin) => margin !== undefined);
  expect(margins(grouped)).toEqual(margins(plain));
});

test("the memory row: its words, a quiet owner chip, the source with its network, the Space and the sources count; heading words at the top of Sources", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const presses: string[] = [];
    const tree = draw(MemoryRow, {
      text: "Dinner on Friday at 8",
      owner: "Yours",
      source: { title: "Tan family · 12 Oct", network: "whatsapp" },
      space: "Family Space",
      sources: "2 sources",
      segment: ONE,
      onPress: () => presses.push("open"),
    });
    const said = everyNode(tree).map(text);
    for (const part of [
      "Dinner on Friday at 8",
      "Yours",
      "Tan family · 12 Oct",
      "Family Space",
      "2 sources",
    ])
      expect(said).toContain(part);
    const [press] = nodes(tree, "Pressable");
    expect(press?.props.accessibilityLabel).toBe(
      "Dinner on Friday at 8. Yours. Tan family · 12 Oct. Family Space. 2 sources",
    );
    (press?.props.onPress as () => void)();
    expect(presses).toEqual(["open"]);
    const heading = draw(MemoryRow, {
      text: "Dinner on Friday at 8",
      owner: "Yours",
      size: "heading",
      segment: ONE,
    });
    const words = nodes(heading, "Text").find(
      (node) => text(node) === "Dinner on Friday at 8",
    );
    expect(styleOf(words!).fontSize).toBe(
      env.theme.textStyle.heading.rn.fontSize,
    );
    expect(nodes(heading, "Pressable")).toHaveLength(0);
  }
});

test("a sheet route is titled on both platforms: in its bar with the system Close on iOS, under M3's handle on Android with no bar items", () => {
  const closed: string[] = [];
  const sheet = () =>
    draw(SheetScreen, {
      title: "Sources",
      onClose: () => closed.push("close"),
      children: createElement(Text, { textStyle: "body", children: "Rows" }),
    });
  useThemeKind("ios");
  const ios = sheet();
  const [options] = nodes(ios, "Stack.Screen");
  expect((options?.props.options as { title: string }).title).toBe("Sources");
  const [close] = nodes(ios, "Stack.Toolbar.Button");
  expect(close?.props.accessibilityLabel).toBe("Close");
  (close?.props.onPress as () => void)();
  expect(closed).toEqual(["close"]);
  useThemeKind("android");
  const android = sheet();
  expect(everyNode(android).map(text)).toContain("Sources");
  expect(nodes(android, "Stack.Toolbar")).toHaveLength(0);
  expect(
    (
      nodes(android, "Stack.Screen")[0]?.props.options as {
        headerShown: boolean;
      }
    ).headerShown,
  ).toBe(false);
  // The body follows the title with no room of its own between the handle and the title (R3-33).
  const said = everyNode(android).map(text);
  expect(said.indexOf("Sources")).toBeLessThan(said.indexOf("Rows"));
});
