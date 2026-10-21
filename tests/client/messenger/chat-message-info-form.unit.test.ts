import { expect, test } from "bun:test";
import {
  draw,
  env,
  loadSource,
  nodes,
  render,
  text,
  useThemeKind,
} from "./ui.support";

// A message's receipts on the kit's form (M14, C132): the groups, their rows
// and what a list leaves out, on both platforms.

const onIos = () => {
  useThemeKind("ios");
  env.system.os = "ios";
};
const onAndroid = () => {
  useThemeKind("android");
  env.system.os = "android";
};

const MessageInfoForm = await loadSource(
  "features/conversation/components/MessageInfoForm.tsx",
  "MessageInfoForm",
);

const people = [
  { userId: "u1", name: "Mei", time: "08:30" },
  { userId: "u2", name: "Daniel", time: "08:41" },
];
const receipts = [
  { title: "Read by", rows: people, more: 2 },
  { title: "Delivered to", rows: [], more: 0 },
];

/** The options the form gave its route, merged in the order it declared them. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

test("iOS: the receipts are the kit's form under the Message Info bar: a titled group for each list that has people, each person a row with the time at its end", () => {
  onIos();
  const tree = draw(MessageInfoForm, { sections: receipts });
  expect(barOf(tree)).toMatchObject({
    title: "Message Info",
    headerLargeTitleEnabled: false,
  });
  expect(nodes(tree, "Form")).toHaveLength(1);
  // The list nobody is in, and nobody is left out of, is not drawn.
  const drawn = nodes(tree, "Section");
  expect(drawn.map((section) => section.props.title)).toEqual(["Read by"]);
  const words = nodes(drawn[0], "SwiftText").map((word) => text(word));
  expect(words).toEqual(["Mei", "08:30", "Daniel", "08:41"]);
  // The people it leaves out are told under the list.
  expect(text(render(drawn[0]?.props.footer))).toBe("and 2 more");
  const without = draw(MessageInfoForm, {
    sections: [{ title: "Read by", rows: people, more: 0 }],
  });
  expect(nodes(without, "Section")[0]?.props.footer).toBeUndefined();
});

test("Android: the receipts are Material list items under a title for each list, the name and the time at its end, and the people left out counted under the list", () => {
  onAndroid();
  const tree = draw(MessageInfoForm, { sections: receipts });
  expect(barOf(tree)).toMatchObject({
    title: "Message Info",
    headerTitle: "Message Info",
  });
  expect(nodes(tree, "ComposeHost")).toHaveLength(1);
  const items = nodes(tree, "ListItem");
  expect(items).toHaveLength(2);
  expect(text(nodes(items[0], "ListItem.HeadlineContent")[0])).toBe("Mei");
  expect(text(nodes(items[0], "ListItem.TrailingContent")[0])).toBe("08:30");
  expect(text(nodes(items[1], "ListItem.HeadlineContent")[0])).toBe("Daniel");
  expect(text(nodes(items[1], "ListItem.TrailingContent")[0])).toBe("08:41");
  // In order: the list's title, its people, what it leaves out; the empty list is not drawn.
  const words = text(tree);
  expect(words.indexOf("Read by")).toBeLessThan(words.indexOf("Mei"));
  expect(words.indexOf("Daniel")).toBeLessThan(words.indexOf("and 2 more"));
  expect(words).not.toContain("Delivered to");
  onIos();
});
