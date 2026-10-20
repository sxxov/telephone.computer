import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  nodes,
  symbols,
  pressable,
  styleOf,
  text,
  useThemeKind,
} from "./ui.support";

const Chip = await load("components/Chip.tsx", "Chip");
const SectionHeader = await load(
  "components/SectionHeader.tsx",
  "SectionHeader",
);
const PlainRow = await load("components/PlainRow.tsx", "PlainRow");
const Icon = await load("components/Icon.tsx", "Icon");

const noop = () => undefined;

test("a chip is a 24 pt capsule: tint for the person's own, a quiet fill otherwise, with an optional mark first", () => {
  useThemeKind("ios-glass");
  const own = draw(Chip, { label: "Yours", tone: "tint", strong: true });
  const [chip] = nodes(own, "View");
  expect(styleOf(chip!)).toMatchObject({
    minHeight: 24,
    borderRadius: 12,
    backgroundColor: env.theme.tokens.accent,
  });
  expect(chip?.props.accessibilityLabel).toBe("Yours");
  const [label] = nodes(own, "Text");
  expect(styleOf(label!)).toMatchObject({
    color: env.theme.tokens.primary,
    fontSize: 13,
    fontWeight: "600",
  });
  const source = draw(Chip, {
    label: "Tan family · 12 Oct",
    leading: createElement("View", { testID: "badge" }),
  });
  expect(styleOf(nodes(source, "View")[0]!).backgroundColor).toBe(
    env.theme.tokens.muted,
  );
  expect(styleOf(nodes(source, "Text")[0]!).color).toBe(
    env.theme.tokens.foreground,
  );
  expect(
    nodes(source, "View").some((node) => node.props.testID === "badge"),
  ).toBe(true);
  useThemeKind("android");
  const android = draw(Chip, { label: "Yours", tone: "tint" });
  expect(styleOf(nodes(android, "View")[0]!).backgroundColor).toBe(
    env.theme.color.surface.screen.inset,
  );
  expect(styleOf(nodes(android, "Text")[0]!).color).toBe("#171717");
});

test("a section header can lead with a tint glyph, and a tinted row is a link", () => {
  useThemeKind("ios-glass");
  const header = draw(SectionHeader, { title: "Memories", icon: "memory" });
  expect(symbols(header, "memory")[0]?.props.tintColor).toBe(
    env.theme.tokens.primary,
  );
  expect(
    symbols(draw(SectionHeader, { title: "Messages" }), "memory"),
  ).toHaveLength(0);
  const link = draw(PlainRow, {
    title: "View all messages…",
    tinted: true,
    chevron: true,
    onPress: noop,
  });
  expect(styleOf(nodes(link, "Text")[0]!).color).toBe(env.theme.tokens.primary);
});

test("the sort icon is the design's Sort glyph, and the memory-history glyphs are named", () => {
  useThemeKind("ios-glass");
  expect(symbols(draw(Icon, { name: "sort" }), "sort")).toHaveLength(1);
  expect(
    symbols(draw(Icon, { name: "replacedBy" }), "replacedBy"),
  ).toHaveLength(1);
  expect(symbols(draw(Icon, { name: "space" }), "space")).toHaveLength(1);
});
