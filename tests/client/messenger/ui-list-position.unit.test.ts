import { expect, test } from "bun:test";
import { createElement, draw, load, nodes, useThemeKind } from "./ui.support";
import "./ui-list.support";

// A page of rows is read from its top (AD2-9's cause, found in GroupedList): FlashList's default keeps the item that
// was first where it was when rows arrive above it, which scrolled them out of sight under the bar.

const ListScreen = await load("screens/ListScreen.tsx", "ListScreen");

test("a list page holds no item in place when rows arrive above it, on both platforms", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(ListScreen, {
      header: { title: "Chats" },
      items: ["a", "b"],
      keyOf: (item: string) => item,
      renderItem: (item: string) => createElement("Text", { children: item }),
    });
    const [list] = nodes(tree, "FlashList");
    expect(list?.props.maintainVisibleContentPosition).toEqual({
      disabled: true,
    });
  }
});
