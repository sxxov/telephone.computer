import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  everyNode,
  load,
  modifiersOf,
  nodes,
  useThemeKind,
  type Node,
} from "./ui.support";

// The glass audit (NU-15, ui.md 1.6): glass is for the floating pieces the
// system has no component for. It is never drawn on content, never inside other
// glass, and glass that sits together shares one container.

const Composer = await load("domain/conversation/Composer.tsx", "Composer");
const GlassSurface = await load("components/GlassSurface.tsx", "GlassSurface");
const PlainRow = await load("components/PlainRow.tsx", "PlainRow");
const Chip = await load("components/Chip.tsx", "Chip");
const Badge = await load("components/Badge.tsx", "Badge");
const Avatar = await load("components/Avatar.tsx", "Avatar");
const IconTile = await load("components/IconTile.tsx", "IconTile");
const SectionHeader = await load(
  "components/SectionHeader.tsx",
  "SectionHeader",
);
const noop = () => undefined;

/** Whether an element draws glass: a glass view, a SwiftUI glass effect, or a system glass button. */
function isGlass(node: r<Node>): boolean {
  return (
    node.type === "GlassView" ||
    modifiersOf(node).some(
      (modifier) =>
        modifier.$type === "glassEffect" ||
        (modifier.$type === "buttonStyle" &&
          (modifier.style === "glass" || modifier.style === "glassProminent")),
    )
  );
}

const glassIn = (tree: unknown) => everyNode(tree).filter(isGlass);

/** Glass that holds other glass: what the audit forbids. */
const glassInsideGlass = (tree: unknown) =>
  glassIn(tree).filter((node) => glassIn(node.props.children).length > 0);

/** A composer with every piece that floats above its row: the reply's strip (a stand-in of the conversation's), a notice and an attachment. */
function stacked(over: r<Record<string, unknown>> = {}) {
  return draw(Composer, {
    text: "",
    onChange: noop,
    placeholder: "Message",
    canSend: false,
    onSend: noop,
    sendLabel: "Send",
    attach: {
      label: "Attach",
      items: [{ key: "photo", label: "Photo", icon: "photo" }],
      onSelect: noop,
    },
    refine: { label: "Refine with a prompt", onPress: noop },
    strip: createElement("View", { testID: "reply-strip" }),
    notices: [
      {
        key: "queued",
        tone: "warning",
        icon: "clock",
        text: "Waiting for network · 1 queued",
      },
    ],
    attachment: {
      label: "Location",
      icon: "location",
      accessibilityLabel: "Remove attachment: Location",
      onRemove: noop,
    },
    ...over,
  });
}

test("the composer's row is one glass group in one SwiftUI host; the pieces above it draw no glass of their own but the chip's", () => {
  useThemeKind("ios");
  const tree = stacked();
  // React Native glass is not used: the row's glass is the host's, so the attach menu, the field's capsule and Send blend.
  expect(nodes(tree, "GlassContainer")).toHaveLength(0);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  const rows = nodes(tree, "GlassEffectContainer").filter(
    (container) => nodes(container, "TextInput").length > 0,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]?.props.spacing).toBe(8);
  // The attach button, the field's capsule and Send are inside it, in one row aligned at the bottom.
  const [row] = nodes(rows[0], "HStack");
  expect(row?.props).toMatchObject({ alignment: "bottom", spacing: 8 });
  expect(glassIn(rows[0]).length).toBe(3);
  // The chip is its own host with its own container, and the notice is a surface, not glass.
  expect(nodes(tree, "SwiftHost")).toHaveLength(2);
});

test("a composer with nothing above its row draws one host and one container", () => {
  useThemeKind("ios");
  const bare = stacked({ strip: null, notices: [], attachment: undefined });
  expect(nodes(bare, "SwiftHost")).toHaveLength(1);
  expect(nodes(bare, "GlassEffectContainer")).toHaveLength(1);
  expect(nodes(bare, "GlassContainer")).toHaveLength(0);
  expect(nodes(bare, "GlassView")).toHaveLength(0);
});

test("no glass is drawn inside other glass, in the composer on either platform", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const tree = stacked();
    expect(glassIn(tree).length).toBeGreaterThan(3);
    expect(glassInsideGlass(tree)).toEqual([]);
  }
  useThemeKind("android");
  const android = stacked();
  // Android has no glass: Material surfaces, in a plain column.
  expect(glassIn(android)).toEqual([]);
  expect(nodes(android, "GlassContainer")).toHaveLength(0);
});

test("glass surfaces take no tone, so there is no sheet or backdrop glass of the app's own", () => {
  useThemeKind("ios");
  const [glass] = nodes(
    draw(GlassSurface, { tone: "tint", radius: 20, children: "x" }),
    "GlassView",
  );
  // The same plain glass whatever is asked: no tint, no stand-in fill.
  expect(glass?.props.tintColor).toBeUndefined();
  expect(glass?.props.glassEffectStyle).toBe("regular");
});

test("glass is never drawn on content: rows, cards and the marks in them have none, on either platform", () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    useThemeKind(kind);
    const content = [
      draw(PlainRow, {
        title: "WhatsApp",
        subtitle: "+60 12-345 6789",
        chevron: true,
        divider: "icon",
        leading: createElement(IconTile, { icon: "whatsapp", tone: "tint" }),
        onPress: noop,
      }),
      draw(Chip, { label: "Yours", tone: "tint" }),
      draw(Badge, { count: 3 }),
      draw(Avatar, { name: "Mum", size: 52, network: "whatsapp" }),
      draw(SectionHeader, { title: "Memories" }),
    ];
    for (const tree of content) expect(glassIn(tree)).toEqual([]);
  }
});
