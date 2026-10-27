import { afterEach, expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  iconNames,
  mount,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";
import { kitModule, noop } from "./ui-kit.support";

// The kit parts of selection mode and the message long press (UL-21): the
// selection bar's overflow menu and Back, the selected row, the reactions
// row, and the context menu's id. These pin rules and behaviour, not a look.

const { SelectionBar } = (await kitModule("screens/index.ts")) as {
  SelectionBar: Component;
};
const { SelectedRow } = (await kitModule(
  "domain/conversation/SelectedRow.tsx",
)) as { SelectedRow: Component };
const { ReactionsRow } = (await kitModule(
  "domain/conversation/ReactionsRow.tsx",
)) as { ReactionsRow: Component };

afterEach(() => {
  env.system.os = "ios";
});

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

const chosen: string[] = [];
const selection = {
  title: "1",
  actions: [{ key: "copy", label: "Copy", icon: "copy", onPress: noop }],
  menu: {
    accessibilityLabel: "More actions",
    items: [
      { key: "reply", label: "Reply", icon: "reply" },
      { key: "star", label: "Star", icon: "star", group: "end" },
    ],
    onSelect: (key: string) => chosen.push(key),
  },
  onClose: noop,
};

test("the selection bar's menu is the last button of Android's bar, and a menu item reaches onSelect", async () => {
  onPlatform("android");
  await warmRoles(
    ["close", "copy", "more", "check", "reply", "star"],
    env.theme.color.text.primary,
  );
  const tree = draw(SelectionBar, selection);
  const [menu] = nodes(tree, "MenuButtonView");
  expect(menu?.props.description).toBe("More actions");
  const items = menu?.props.items as { key: string; label: string }[];
  expect(items.map((item) => item.label)).toEqual(["Reply", "Star"]);
  (menu?.props.onItemChosen as (event: unknown) => void)({
    nativeEvent: { key: "star" },
  });
  expect(chosen).toEqual(["star"]);
  // No menu given: no overflow button; an empty one draws none either.
  const without = { ...selection, menu: undefined };
  expect(nodes(draw(SelectionBar, without), "MenuButtonView")).toHaveLength(0);
  const empty = { ...selection, menu: { ...selection.menu, items: [] } };
  expect(nodes(draw(SelectionBar, empty), "MenuButtonView")).toHaveLength(0);
});

test("on iOS the menu follows the actions in the bottom toolbar, with its groups set apart", () => {
  onPlatform("ios");
  const tree = draw(SelectionBar, selection);
  const bottom = nodes(tree, "Stack.Toolbar").find(
    (node: r<Node>) => node.props.placement === "bottom",
  )!;
  const [menu] = nodes(bottom, "Stack.Toolbar.Menu");
  expect(menu?.props.accessibilityLabel).toBe("More actions");
  // Reply alone; Star is a group of its own, an inline section.
  expect(
    nodes(menu, "Stack.Toolbar.MenuAction").map((action: r<Node>) =>
      text(action),
    ),
  ).toEqual(["Reply", "Star"]);
  // The menu itself, and the inline section of the grouped item.
  expect(nodes(menu, "Stack.Toolbar.Menu")).toHaveLength(2);
  const without = draw(SelectionBar, { ...selection, menu: undefined });
  expect(nodes(without, "Stack.Toolbar.Menu")).toHaveLength(0);
});

test("Back leaves selection mode instead of the screen, and the listener goes with the bar", () => {
  onPlatform("android");
  let closed = 0;
  const bar = mount(SelectionBar, {
    ...selection,
    onClose: () => {
      closed += 1;
    },
  });
  bar.flush();
  const listener = env.native.back.at(-1);
  // The press is handled here: the screen is not popped.
  expect(listener?.()).toBe(true);
  expect(closed).toBe(1);
  bar.unmount();
  expect(env.native.back).not.toContain(listener);
});

test("Android's selected row is the quiet fill across the whole width, out past the timeline's margin, with the checked mark at its left (C137)", () => {
  onPlatform("android");
  const incoming = draw(SelectedRow, {
    mine: false,
    children: createElement("View", { testID: "row" }),
  });
  const [highlight] = nodes(incoming, "View");
  // The fill bleeds out past the timeline's side margin by exactly that margin; the message keeps the margin as its own padding.
  const style = styleOf(highlight!);
  expect(style.marginHorizontal).toBeLessThan(0);
  expect(style.backgroundColor).toBe(
    env.theme.state.selectedBand[env.theme.scheme],
  );
  expect(
    nodes(incoming, "View").some(
      (node: r<Node>) =>
        styleOf(node).paddingHorizontal === -(style.marginHorizontal as number),
    ),
  ).toBe(true);
  // The mark is checked and sits at the left, over the whole height of the row.
  expect(iconNames(incoming)).toContain("check");
  const holder = nodes(incoming, "View").find(
    (node: r<Node>) => styleOf(node).position === "absolute",
  );
  expect(styleOf(holder!)).toMatchObject({ top: 0, bottom: 0 });
  // An incoming message moves right for the mark by a transform, so its bubble keeps its width and its lines.
  const moved = nodes(incoming, "View").find(
    (node: r<Node>) => styleOf(node).transform !== undefined,
  );
  expect(styleOf(moved!).transform).toEqual([
    { translateX: expect.any(Number) as number },
  ]);
  expect(styleOf(moved!).width).toBeUndefined();
  // The user's own message, on the right, has room already, and the mark too.
  const mine = draw(SelectedRow, {
    mine: true,
    children: createElement("View", { testID: "row" }),
  });
  expect(
    nodes(mine, "View").some(
      (node: r<Node>) => styleOf(node).transform !== undefined,
    ),
  ).toBe(false);
  expect(iconNames(mine)).toContain("check");
});

test("the reactions above a selected message are the row's own part, over the message and not beside it (AD2-12)", () => {
  onPlatform("android");
  for (const mine of [false, true]) {
    const tree = draw(SelectedRow, {
      mine,
      above: createElement("View", { testID: "reactions" }),
      children: createElement("View", { testID: "row" }),
    });
    // The wrapper that holds the message holds them too, the reactions first, and it is a column: the bubble's own slot is a line.
    const holds = (node: r<Node>, id: string) =>
      nodes(node, "View").some((inner: r<Node>) => inner.props.testID === id);
    // The innermost view that holds both is their parent.
    const wrapper = nodes(tree, "View")
      .filter((node: r<Node>) => holds(node, "reactions") && holds(node, "row"))
      .at(-1);
    const ids = nodes(wrapper, "View").flatMap((node: r<Node>) =>
      typeof node.props.testID === "string" ? [node.props.testID] : [],
    );
    expect(ids).toEqual(["reactions", "row"]);
    expect(styleOf(wrapper!).flexDirection).toBeUndefined();
  }
});

const options = [
  {
    emoji: "👍",
    label: "Thumbs up",
    accessibilityLabel: "React with Thumbs up",
  },
  {
    emoji: "❤️",
    label: "Love",
    accessibilityLabel: "Remove Love reaction",
    picked: true,
  },
];

test("the reactions row draws no shadow, names each button, and marks the picked one apart from the rest", () => {
  onPlatform("android");
  const tree = draw(ReactionsRow, { options, onReact: noop });
  for (const node of nodes(tree, "View")) {
    const style = styleOf(node);
    for (const shadow of ["shadowColor", "shadowOpacity", "elevation"])
      expect(style[shadow]).toBeUndefined();
  }
  const buttons = nodes(tree, "Pressable");
  expect(
    buttons.map((button: r<Node>) => button.props.accessibilityLabel),
  ).toEqual(["React with Thumbs up", "Remove Love reaction"]);
  const fills = buttons.map(
    (button: r<Node>) => styleOf(nodes(button, "View")[0]!).backgroundColor,
  );
  expect(fills[0]).toBeUndefined();
  expect(fills[1]).toBeDefined();
  // Placed by role at either end of the row.
  const end = draw(ReactionsRow, {
    options,
    onReact: noop,
    layout: { align: "end" },
  });
  expect(styleOf(nodes(end, "View")[0]!).alignSelf).toBe("flex-end");
});

/** The relative luminance of a `#RRGGBB` grey, for the order of tones. */
function level(hex: string): number {
  return Number.parseInt(hex.slice(1, 3), 16);
}

test("in dark the selected band sits below the bubble and the reactions capsule, which rests lighter than the band (AD4-18)", async () => {
  const { STATE_ROLES } =
    (await import("../../../packages/client/messenger/src/ui/theme/states")) as {
      STATE_ROLES: { selectedBand: { light: string; dark: string } };
    };
  const { ANDROID_TONES } =
    (await import("../../../packages/client/messenger/src/ui/theme/reference")) as {
      ANDROID_TONES: Record<string, { light: string; dark: string }>;
    };
  const band = STATE_ROLES.selectedBand;
  // Raised things are lighter than what they sit on in dark, as in light: the bubble (raised) and the capsule (the modal's raised).
  expect(level(band.dark)).toBeLessThan(level(ANDROID_TONES.raised!.dark));
  expect(level(ANDROID_TONES.raised!.dark)).toBeLessThan(
    level(ANDROID_TONES.sheetRaised!.dark),
  );
  expect(level(band.dark)).toBeGreaterThan(level(ANDROID_TONES.page!.dark));
  expect(level(band.light)).toBeLessThan(level(ANDROID_TONES.raised!.light));
  expect(level(band.light)).toBeLessThan(level(ANDROID_TONES.page!.light));
});

test("the selected row's mark sits on the 16 dp margin, as the captions do, and the reactions start where the bubble does (AD4-12)", () => {
  onPlatform("android");
  const row = draw(SelectedRow, {
    mine: false,
    avatar: true,
    above: createElement("View", { testID: "above" }),
    children: createElement("View", { testID: "row" }),
  });
  const holder = nodes(row, "View").find(
    (node: r<Node>) => styleOf(node).position === "absolute",
  );
  // The mark's holder is in a view that reaches the screen's edge, with no padding in the way.
  const edge = nodes(row, "View").find((node: r<Node>) =>
    nodes(node, "View").includes(holder!),
  );
  expect(styleOf(edge!).paddingHorizontal).toBeUndefined();
  expect(styleOf(edge!).paddingLeft).toBeUndefined();
  // The capsule moves with the message, by a transform, and starts after the avatar column.
  const moved = nodes(row, "View").filter(
    (node: r<Node>) => styleOf(node).transform !== undefined,
  );
  expect(moved.length).toBe(2);
});
