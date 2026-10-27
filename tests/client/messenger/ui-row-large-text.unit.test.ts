import { afterEach, expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";

// AD2-11: from the layout's large-text threshold a row's value or action goes
// under its title on iOS, at its own width, so a title is never squeezed by a
// value and a button's words never break; the chevron stays at the row's end.
// Android's Material list items keep their trailing content at the end.

const FormRow = await load("lists/FormRow.tsx", "FormRow");
const Row = await load("lists/Row.tsx", "Row");

const noop = () => undefined;
/** Dynamic Type's xxxL: above iOS's `largeTextFrom` (xxL, 1.235). */
const LARGE = 1.353;

afterEach(() => {
  env.window.fontScale = 1;
});

function onPlatform(kind: "ios" | "android", fontScale: number) {
  useThemeKind(kind);
  env.system.os = kind;
  env.window.fontScale = fontScale;
}

/** The SwiftUI stacks that hold a row's title, and what else they hold. */
function titleStacks(tree: unknown, title: string): Node[] {
  return nodes(tree, "VStack").filter((stack: r<Node>) =>
    text(stack).includes(title),
  );
}

test("iOS: at large text a row's button goes under its title, whole, and at normal size it stays at the row's end", () => {
  const row = {
    title: "Pixel 8",
    subtitle: "Last active 9h ago",
    trailing: {
      kind: "button",
      label: "Revoke",
      tone: "destructive",
      onPress: noop,
    },
  };
  onPlatform("ios", 1);
  expect(
    titleStacks(draw(FormRow, row), "Pixel 8").some((stack: r<Node>) =>
      text(stack).includes("Revoke"),
    ),
  ).toBe(false);
  onPlatform("ios", LARGE);
  const tree = draw(FormRow, row);
  const under = titleStacks(tree, "Pixel 8").filter((stack: r<Node>) =>
    text(stack).includes("Revoke"),
  );
  expect(under.length).toBe(1);
  // The one button, under the words, not drawn a second time at the end.
  expect(nodes(tree, "SwiftButton").length).toBe(1);
  expect(nodes(under[0], "SwiftButton").length).toBe(1);
});

test("iOS: at large text a value goes under its title and the disclosure chevron stays at the row's end", () => {
  const row = {
    title: "View Space",
    leading: { kind: "icon", icon: "space" },
    trailing: { kind: "value", value: "Falcon team", chevron: true },
    onPress: noop,
  };
  onPlatform("ios", 1);
  expect(
    titleStacks(draw(FormRow, row), "View Space").some((stack: r<Node>) =>
      text(stack).includes("Falcon team"),
    ),
  ).toBe(false);
  onPlatform("ios", LARGE);
  const tree = draw(FormRow, row);
  const under = titleStacks(tree, "View Space").filter((stack: r<Node>) =>
    text(stack).includes("Falcon team"),
  );
  expect(under.length).toBe(1);
  const chevrons = (scope: unknown) =>
    nodes(scope, "SwiftImage").filter(
      (image: r<Node>) => image.props.systemName === ICONS.forward.ios,
    );
  expect(chevrons(tree).length).toBe(1);
  expect(chevrons(under[0]).length).toBe(0);
});

test("iOS: a row with no value or action keeps its one line at large text, and a switch is the system's", () => {
  onPlatform("ios", LARGE);
  const plain = draw(FormRow, { title: "Encryption", subtitle: "On" });
  // Only the words' own stack: no wrapper for a value or action that is not there.
  expect(titleStacks(plain, "Encryption").length).toBe(1);
  const toggle = draw(FormRow, {
    title: "Notifications",
    trailing: { kind: "switch", value: true, onChange: noop },
  });
  expect(nodes(toggle, "Toggle").length).toBe(1);
});

/** The line a `Row` draws its content in, and the block of its words inside it. */
function wordsOf(tree: unknown): Node {
  const line = nodes(tree, "View").find(
    (node: r<Node>) => styleOf(node).minHeight !== undefined,
  );
  const children = (line?.props.children ?? []) as unknown[];
  const block = children.find(
    (child: unknown) =>
      typeof child === "object" &&
      child !== null &&
      styleOf(child as Node).flex === 1,
  );
  if (block === undefined) throw new Error("No block of words");
  return block as Node;
}

test("a list row's value goes under its title at large text on iOS only", () => {
  const row = {
    title: "Memories",
    density: "setting",
    trailing: { kind: "value", value: "12" },
  };
  onPlatform("ios", 1);
  expect(text(wordsOf(draw(Row, row)))).not.toContain("12");
  onPlatform("ios", LARGE);
  expect(text(wordsOf(draw(Row, row)))).toContain("12");
  onPlatform("android", LARGE);
  expect(text(wordsOf(draw(Row, row)))).not.toContain("12");
});
