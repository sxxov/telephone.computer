import { folderContract, noop } from "./ui-kit.support";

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
