import { expect, test } from "bun:test";
import { call, nodes, styleOf, useThemeKind } from "./conversation.support";
import { load, mount } from "./ui.support";
import { SHEET_DRAWN_AFTER_MS } from "../../../packages/client/messenger/src/limits";

// The reply sheet comes in laid out and undrawn, then rises from the dock's bottom edge (C150, W4-SHEET-1): its first frames from the
// long-press menu were the sheet at half height with its rows overlapping and the lifted message over them.

const ReplySheet = await load(
  "domain/conversation/ReplySheet.tsx",
  "ReplySheet",
);
const noop = () => undefined;
const PROPS = {
  maxHeight: 400,
  replied: null,
  suggestions: null,
  ask: null,
  onCollapse: noop,
  collapseLabel: "Hide reply suggestions",
  onSettled: noop,
};

test("the sheet is not drawn while its layout is still arriving, and is drawn, risen into place, once the layout has been still, and says so once", async () => {
  useThemeKind("ios");
  let settled = 0;
  const props = {
    ...PROPS,
    onSettled: () => {
      settled += 1;
    },
  };
  const shown = mount(ReplySheet, props);
  const root = () => nodes(shown.tree, "Animated.View")[0]!;
  // Mounted, it holds its place (the dock measures it) and draws nothing.
  expect(styleOf(root()).opacity).toBe(0);
  call(root(), "onLayout", { nativeEvent: { layout: { height: 300 } } });
  shown.update(props);
  expect(styleOf(root()).opacity).toBe(0);
  // Its layout changed again before the wait ran out (rows wrapping at their width): the wait starts over.
  await Bun.sleep(SHEET_DRAWN_AFTER_MS / 2);
  call(root(), "onLayout", { nativeEvent: { layout: { height: 340 } } });
  await Bun.sleep(SHEET_DRAWN_AFTER_MS / 2 + 20);
  shown.update(props);
  expect(styleOf(root()).opacity).toBe(0);
  await Bun.sleep(SHEET_DRAWN_AFTER_MS);
  shown.update(props);
  expect(styleOf(root()).opacity).toBe(1);
  const [lift] = styleOf(root()).transform as readonly { translateY: number }[];
  expect(lift?.translateY).toBe(0);
  // The settle is one signal, given as the sheet starts to rise, not once per layout.
  expect(settled).toBe(1);
  shown.unmount();
});
