import { expect, test } from "bun:test";
import {
  draw,
  env,
  everyNode,
  loadSource,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import "./ui-list.support";

// A message's memories sheet (C137) on the kit (UL-22, R3-24): the kit's
// Sheet titled Memories, one group of the one memory row, each opening its
// sources, and View all when the message has more.

const MemoriesSheetView = await loadSource(
  "features/conversation/components/MemoriesSheetView.tsx",
  "MemoriesSheetView",
);

const entries = [
  {
    id: "a",
    text: "Clinic visit for Ah Ma at 11",
    owner: "yours",
    ownerId: null,
  },
  { id: "b", text: "Mei likes tea", owner: "shared", ownerId: "user-mei" },
];

function sheet(
  count: number,
  list: readonly unknown[] | null = entries,
  kind: ThemeKind = "ios",
) {
  const calls: string[] = [];
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
  const tree = draw(MemoriesSheetView, {
    entries: list,
    count,
    onClose: () => calls.push("close"),
    onOpenMemory: (id: string) => calls.push(`memory:${id}`),
    onViewAll: () => calls.push("all"),
  });
  env.system.os = "ios";
  return { tree, calls };
}

const words = (tree: unknown) => everyNode(tree).map(text);
const press = (node: r<Node>) => (node.props.onPress as () => void)();

test("the sheet is the platform's, titled Memories, and the system closing it is reported", () => {
  const ios = sheet(2);
  const [frame] = nodes(ios.tree, "BottomSheet");
  expect(frame?.props.isPresented).toBe(true);
  expect(words(ios.tree)).toContain("Memories");
  (frame?.props.onIsPresentedChange as (open: boolean) => void)(false);
  expect(ios.calls).toEqual(["close"]);
  expect(nodes(sheet(0, null).tree, "BottomSheet")[0]?.props.isPresented).toBe(
    false,
  );
  const android = sheet(2, entries, "android");
  const [modal] = nodes(android.tree, "ModalBottomSheet");
  expect(words(android.tree)).toContain("Memories");
  (modal?.props.onDismissRequest as () => void)();
  expect(android.calls).toEqual(["close"]);
  expect(
    nodes(sheet(0, null, "android").tree, "ModalBottomSheet"),
  ).toHaveLength(0);
});

test("each memory is the one memory row with whose it is, to three lines, opening its sources; View all ends the group when there are more", () => {
  for (const kind of ["ios", "android"] as const) {
    const { tree, calls } = sheet(3, entries, kind);
    expect(words(tree)).toContain("Clinic visit for Ah Ma at 11");
    expect(words(tree)).toContain("Yours");
    expect(words(tree)).toContain("Shared");
    const memory = nodes(tree, "Text").find(
      (node) => text(node) === "Clinic visit for Ah Ma at 11",
    );
    expect(memory?.props.numberOfLines).toBe(3);
    press(pressable(tree, "Clinic visit for Ah Ma at 11. Yours"));
    press(pressable(tree, "Mei likes tea. Shared"));
    press(pressable(tree, "View all message memories…"));
    expect(calls).toEqual(["memory:a", "memory:b", "all"]);
  }
  expect(words(sheet(2).tree)).not.toContain("View all message memories…");
});

test("the words are Body and the rows have the memory row's room (R3-24); the group is lighter than the sheet in light and dark (§0 R-1)", () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    const { tree } = sheet(3, entries, kind);
    const memory = nodes(tree, "Text").find(
      (node) => text(node) === "Clinic visit for Ah Ma at 11",
    );
    expect(styleOf(memory!).fontSize).toBe(
      env.theme.textStyle.body.rn.fontSize,
    );
    const fills = everyNode(tree)
      .map((node) => styleOf(node).backgroundColor)
      .filter((fill) => fill !== undefined);
    const { modal } = env.theme.color.surface;
    expect(fills).toContain(modal.base);
    expect(fills).toContain(modal.raised);
  }
});
