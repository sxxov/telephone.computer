import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  load,
  nodes,
  styleOf,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-list.support";

// AD2-9: a grouped list is read from its top. What appears above the item
// that was first (the recent searches, which load after the first draw) shows
// at the top; the list never holds its first item in place by scrolling the
// new ones out of view, which drew them over the scope pills. Nor does it
// leave its top to the system's inset adjustment, which a bar changing its
// height as search starts left half applied: the list pads its own top.

const GroupedList = await load("lists/GroupedList.tsx", "GroupedList");
const Row = await load("lists/Row.tsx", "Row");

test("the grouped list does not maintain the visible content position, on both platforms", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(GroupedList, {
      items: ["a", "b"],
      keyOf: (item: string) => item,
      kindOf: () => "row",
      renderItem: (item: string) =>
        createElement(Row, { density: "setting", title: item }),
    });
    const [list] = nodes(tree, "FlashList");
    expect(list?.props.maintainVisibleContentPosition).toEqual({
      disabled: true,
    });
  }
});

test("the grouped list pads its own top and bottom and leaves no inset to the system's adjustment", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(GroupedList, {
      items: ["a"],
      keyOf: (item: string) => item,
      kindOf: () => "row",
      renderItem: (item: string) =>
        createElement(Row, { density: "setting", title: item }),
      top: createElement(Row, { density: "setting", title: "Scope" }),
    });
    const [list] = nodes(tree, "FlashList");
    expect(list?.props.contentInsetAdjustmentBehavior).toBe("never");
    // Without a bar over it the list starts at its top.
    const header = list?.props.ListHeaderComponent as Node;
    // The room is a value that moves to a new room rather than jumping (W5-home); with no bar over it, it is at rest at 0.
    expect(
      (styleOf(header).paddingTop as unknown as { value: number }).value,
    ).toBe(0);
  }
});
