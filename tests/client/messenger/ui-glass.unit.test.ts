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
const Row = await load("lists/Row.tsx", "Row");
const Badge = await load("identity/Badge.tsx", "Badge");
const Avatar = await load("identity/Avatar.tsx", "Avatar");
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
  // A draft, so Send is the enabled glass (a disabled control is the flat disabled look, AD0-10).
  return draw(Composer, {
    text: "On my way",
    onChange: noop,
    placeholder: "Message",
    canSend: true,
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

test("the composer's row is one group in one SwiftUI host, its field opaque and flat; the pieces above it draw no glass of their own (AD1-1, AD1-26)", () => {
  useThemeKind("ios");
  const tree = stacked();
  // React Native glass is not used, and the row draws none of its own: it is one SwiftUI group.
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
  // The field is an opaque inset (AD1-26); Attach and Send are the kit's flat circles (AD1-1).
  expect(glassIn(rows[0]).length).toBe(0);
  // The chip is its own host, flat like every kit fill, and the notice is a surface, not glass.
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
    // The composer draws no glass at all now (AD1-1, AD1-26), so none can sit inside another.
    expect(glassIn(tree).length).toBe(0);
    expect(glassInsideGlass(tree)).toEqual([]);
  }
  useThemeKind("android");
  const android = stacked();
  // Android has no glass: Material surfaces, in a plain column.
  expect(glassIn(android)).toEqual([]);
  expect(nodes(android, "GlassContainer")).toHaveLength(0);
});

test("glass is never drawn on content: rows and the marks in them have none, on either platform (a chip is a button, glass on iOS by §0 R-3)", () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    useThemeKind(kind);
    const content = [
      draw(Row, {
        density: "contact",
        title: "WhatsApp",
        subtitle: "+60 12-345 6789",
        leading: { kind: "avatar", name: "Mum", badge: "whatsapp" },
        trailing: { kind: "chevron" },
        onPress: noop,
      }),
      draw(Badge, { count: 3 }),
      draw(Avatar, { name: "Mum", size: "header", badge: "whatsapp" }),
    ];
    for (const tree of content) expect(glassIn(tree)).toEqual([]);
  }
});
