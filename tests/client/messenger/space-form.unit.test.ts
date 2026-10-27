import { expect, test } from "bun:test";
import "./ui.support";
import "./space-native.support";
import { windowOf } from "../../../packages/client/messenger/src/lib/paging";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The native form's building blocks (C132) the Space flow and the Space screen
// draw with: a SwiftUI `Form` of sections and rows on iOS, a Compose list of
// Material 3 items on Android. The blocks are render-only.

const FormRow = await load("lists/FormRow.tsx", "FormRow");
const FormSection = await load("lists/native/SectionNative.tsx", "FormSection");
const FormCustom = await load("lists/native/FormCustom.tsx", "FormCustom");
const FormScreen = await load("screens/form/NativeForm.tsx", "FormScreen");
const FormPlain = await load("screens/form/FormPlain.tsx", "FormPlain");

const noop = () => undefined;
const call = (node: r<Node>, prop = "onPress", ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);
const one = (tree: unknown, type: string): Node => {
  const found = nodes(tree, type);
  expect(found).toHaveLength(1);
  return found[0]!;
};
const fontOf = (node: r<Node>) => modifierOf(node, "font");
/** The corners a Compose segment is clipped to. */
const cornersOf = (node: r<Node>) =>
  (modifierOf(node, "clip").shape as { corners: unknown }).corners;
const colorOf = (node: r<Node>) => modifierOf(node, "foregroundStyle").style;

test("a section is SwiftUI's Section on iOS and a titled segmented list on Android, the outer corners large and the inner small", () => {
  useThemeKind("ios");
  const rows = ["a", "b", "c"].map((title) =>
    createElement(FormRow, { title }),
  );
  const ios = draw(FormSection, {
    title: "Members",
    footer: "Newest first",
    children: rows,
  });
  const section = one(ios, "Section");
  expect(section.props.title).toBe("Members");
  expect(text(section.props.footer)).toBe("Newest first");
  expect(nodes(ios, "SwiftButton")).toHaveLength(0);
  expect(nodes(ios, "HStack").length).toBeGreaterThanOrEqual(3);
  const bare = draw(FormSection, { children: rows });
  expect(one(bare, "Section").props.title).toBeUndefined();
  expect(one(bare, "Section").props.footer).toBeUndefined();
  useThemeKind("android");
  const android = draw(FormSection, {
    title: "Members",
    footer: "Newest first",
    children: [...rows, null, false],
  });
  const columns = nodes(android, "Column");
  // The header, one segment for each row, and the footer; a missing row leaves no empty segment.
  expect(columns).toHaveLength(5);
  expect(text(columns[0])).toBe("Members");
  expect(text(columns[4])).toBe("Newest first");
  const outer = env.theme.radius.card;
  const corners = columns.slice(1, 4).map((column) => cornersOf(column));
  expect(corners).toEqual([
    { topStart: outer, topEnd: outer, bottomStart: 4, bottomEnd: 4 },
    { topStart: 4, topEnd: 4, bottomStart: 4, bottomEnd: 4 },
    { topStart: 4, topEnd: 4, bottomStart: outer, bottomEnd: outer },
  ]);
  for (const column of columns.slice(1, 4))
    expect(modifierOf(column, "background").color).toBe(
      env.theme.color.surface.screen.raised,
    );
  // A one-row section is rounded all round; it opens with the group gap, untitled.
  const single = nodes(
    draw(FormSection, { children: rows.slice(0, 1) }),
    "Column",
  );
  expect(text(single[0])).toBe("");
  expect(cornersOf(single[1]!)).toEqual({
    topStart: outer,
    topEnd: outer,
    bottomStart: outer,
    bottomEnd: outer,
  });
});

test("a form fills its screen in a host, ends above the bottom action (iOS: runs under it with room to scroll clear), and hosts a React Native view at its width", () => {
  useThemeKind("ios");
  const ios = draw(FormScreen, {
    bottomInset: 90,
    children: createElement(FormSection, { children: [] }),
  });
  const host = one(ios, "SwiftHost");
  // iOS: the form runs under the floating buttons (ui.md 6.5) and ends with an empty section of their height.
  expect(host.props.style).toEqual([{ flex: 1, marginBottom: 0 }, undefined]);
  const form = one(host, "Form");
  const room = nodes(form, "Spacer").at(-1);
  expect(modifierOf(room!, "frame")).toMatchObject({ height: 90 });
  expect(modifierOf(room!, "listRowBackground").color).toBe("clear");
  useThemeKind("android");
  const android = draw(FormScreen, {
    children: createElement(FormSection, { children: [] }),
  });
  const list = one(android, "LazyColumn");
  expect(list.props.contentPadding).toMatchObject({ start: 16, end: 16 });
  expect(list.props.verticalArrangement).toEqual({ spacedBy: 2 });
  expect((one(android, "ComposeHost").props.style as unknown[])[0]).toEqual({
    flex: 1,
    marginBottom: 0,
  });
  // A React Native view in the form is hosted by the platform's own host, taking its height from the view.
  const custom = createElement("View", { testID: "picker" });
  useThemeKind("ios");
  expect(
    one(draw(FormCustom, { children: custom }), "SwiftRNHostView").props
      .matchContents,
  ).toEqual({ vertical: true });
  useThemeKind("android");
  expect(
    one(draw(FormCustom, { children: custom }), "ComposeRNHostView").props
      .matchContents,
  ).toEqual({ vertical: true });
  expect(
    everyNode(draw(FormCustom, { children: custom })).some(
      (node) => node.props.testID === "picker",
    ),
  ).toBe(true);
  // Compose lays the hosted view out at the view's own width, so on Android it sits in a root of the form's
  // width, the screen less the list's side padding. iOS's host does the same (DR-09), so there the root is the
  // row's width: the window less the form's margins and the row's insets (16 each at this width), or less the
  // margins only for a row with no insets (`bare`), or the window for a full-width one.
  const widths = (kind: "ios" | "android") => {
    useThemeKind(kind);
    return everyNode(draw(FormCustom, { children: custom }))
      .map(
        (node) => (node.props.style as { width?: number } | undefined)?.width,
      )
      .filter((width) => width !== undefined);
  };
  expect(widths("android")).toEqual([env.window.width - 32]);
  expect(widths("ios")).toEqual([env.window.width - 64]);
  const iosWidth = (props: r<Record<string, unknown>>) =>
    everyNode(draw(FormCustom, { children: custom, ...props }))
      .map(
        (node) => (node.props.style as { width?: number } | undefined)?.width,
      )
      .filter((width) => width !== undefined);
  expect(iosWidth({ bare: true })).toEqual([env.window.width - 32]);
  expect(iosWidth({ bare: true, full: true })).toEqual([env.window.width]);
});

test("Android: a plain block (a card, a callout) has the gap a group has above it, so it is never 2 dp under the block before it; the block at the top has none (AD0-109)", () => {
  useThemeKind("android");
  const block = createElement("View", { testID: "block" });
  const top = (flags: r<Record<string, boolean>>) =>
    modifiersOf(one(draw(FormPlain, { ...flags, children: block }), "Column"))
      .filter((modifier) => modifier.$type === "padding")
      .map((modifier) => modifier.top);
  expect(top({})).toEqual([
    env.theme.layout.section - 2 * env.theme.layout.segmentGap,
  ]);
  expect(top({ flush: true })).toEqual(top({}));
  expect(top({ lead: true })).toEqual([]);
  useThemeKind("ios");
});

test("a long list is drawn a window at a time: the first hundred rows, then a hundred more with each page", () => {
  expect(windowOf(0, 1)).toEqual({ shown: 0, more: false });
  expect(windowOf(40, 1)).toEqual({ shown: 40, more: false });
  expect(windowOf(100, 1)).toEqual({ shown: 100, more: false });
  expect(windowOf(101, 1)).toEqual({ shown: 100, more: true });
  expect(windowOf(5000, 3)).toEqual({ shown: 300, more: true });
  expect(windowOf(5000, 50)).toEqual({ shown: 5000, more: false });
});
