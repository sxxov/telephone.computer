import { expect, test } from "bun:test";
import { draw, everyNode, type Component, type Node } from "./ui.support";
import { folderContract, kitModule, noop } from "./ui-kit.support";

// RFC §7.1: Text, NativeText (kit only), Icon, Surface, Box, Stack, Touchable.
const RFC = [
  "Box",
  "Icon",
  "NativeText",
  "Stack",
  "Surface",
  "Text",
  "Touchable",
];

folderContract("primitives", RFC, {
  Box: { props: { padding: "item", children: "Inside" }, shows: "Inside" },
  Icon: {
    props: { name: "search", size: "row", accessibilityLabel: "Search" },
    shows: "Search",
  },
  NativeText: {
    props: { textStyle: "body", children: "Native" },
    shows: "Native",
  },
  Stack: {
    props: { direction: "horizontal", gap: "item", children: "Row" },
    shows: "Row",
  },
  Surface: { props: { level: "raised", children: "Card" }, shows: "Card" },
  Text: {
    props: {
      textStyle: "rowTitle",
      tone: "secondary",
      strong: true,
      children: "Aisha",
    },
    shows: "Aisha",
  },
  Touchable: {
    props: { onPress: noop, accessibilityLabel: "Open", children: "Open" },
    shows: "Open",
  },
});

test("a stack with a label is one element to a screen reader, which hears the label and never the children's changes", async () => {
  const { Stack } = (await kitModule("primitives/index.ts")) as {
    Stack: Component;
  };
  const tree = draw(Stack, {
    accessibilityLabel: "10,000 credits",
    children: "4,200",
  });
  const [group] = everyNode(tree).filter(
    (node: r<Node>) => node.props.accessible === true,
  );
  expect(group?.props).toMatchObject({
    accessibilityLabel: "10,000 credits",
    accessibilityLiveRegion: "none",
  });
  expect(
    everyNode(draw(Stack, { children: "Plain" })).some(
      (node: r<Node>) => node.props.accessible === true,
    ),
  ).toBe(false);
});
