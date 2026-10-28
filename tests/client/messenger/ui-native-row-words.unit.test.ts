import { expect, test } from "bun:test";
import { draw, env, load, nodes, useThemeKind, type Node } from "./ui.support";
import "./ui-kit.support";

// An Android row's title is one native text view. `@expo/ui` sends a text with a note inside it as spans and a text without
// one as plain `text`, and clears the field a text stops sending; the native view takes `text` as non-null and rejects the
// clearing ("Cannot set prop 'text' on view", a red dev error on Chat Settings, and in a release build the row keeps its old
// words). So a title that gains or loses its note is a different view: its key says which form it is.

const FormRow = await load("lists/FormRow.tsx", "FormRow");

const noop = () => undefined;

function headline(props: r<Record<string, unknown>>): Node {
  useThemeKind("android");
  env.system.os = "android";
  const tree = draw(FormRow, { onPress: noop, ...props });
  const [words] = nodes(
    nodes(tree, "ListItem.HeadlineContent")[0],
    "ComposeText",
  );
  if (words === undefined) throw new Error("No title");
  return words;
}

const keyOf = (node: r<Node>) => (node as { key?: unknown }).key;

test("a member's title draws as its own view with a note and as another without one, so no view is switched between plain text and spans", () => {
  const bare = headline({ title: "+1 555-010-0001" });
  const named = headline({
    title: "+1 555-010-0001",
    titleNote: "~Aisha",
  });
  const typed = headline({ title: "+1 555-010-0001 ~Aisha" });
  expect(keyOf(bare)).toBeDefined();
  expect(keyOf(named)).toBeDefined();
  // A note arriving, and one going: never the same view.
  expect(keyOf(named)).not.toBe(keyOf(bare));
  // The note as the row's own part and the note found in the title are one form, so one view.
  expect(keyOf(typed)).toBe(keyOf(named));
  // Two titles of the same form keep their view and update its text in place.
  expect(keyOf(headline({ title: "Ben" }))).toBe(keyOf(bare));
  useThemeKind("ios");
  env.system.os = "ios";
});

test("Android: a row that opens a page reserves the chevron's box in its first layout, whether or not the glyph's image has been drawn", () => {
  useThemeKind("android");
  env.system.os = "android";
  const tree = draw(FormRow, {
    title: "View Space",
    trailing: { kind: "value", value: "Falcon team", chevron: true },
    onPress: noop,
  });
  const [trailing] = nodes(tree, "ListItem.TrailingContent");
  // The value, then the chevron's box: a Row of the glyph's size that holds the icon once it is drawn.
  const boxes = nodes(trailing, "Row").filter((row: r<Node>) =>
    (
      (row.props.modifiers ?? []) as r<{ $type: string; width?: number }[]>
    ).some((modifier) => modifier.$type === "size"),
  );
  expect(boxes).toHaveLength(1);
  useThemeKind("ios");
  env.system.os = "ios";
});
