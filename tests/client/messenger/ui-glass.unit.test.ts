import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  everyNode,
  load,
  modifiersOf,
  mount,
  nodes,
  useThemeKind,
  type Node,
} from "./ui.support";

// The glass audit (NU-15, ui.md 1.6): glass is for the floating pieces the
// system has no component for. It is never drawn on content, never inside other
// glass, and glass that sits together shares one container.

const Composer = await load("domain/conversation/Composer.tsx", "Composer");
const ReplyStrip = await load(
  "domain/conversation/ReplyStrip.tsx",
  "ReplyStrip",
);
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

test("the composer's row is one group in one SwiftUI host and one container; its three shapes are the system's glass, the pieces above it are their own host (OWN-2, T16)", () => {
  useThemeKind("ios");
  const tree = stacked();
  // React Native glass is not used: the row is one SwiftUI group.
  expect(nodes(tree, "GlassContainer")).toHaveLength(0);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  const rows = nodes(tree, "GlassEffectContainer").filter(
    (container) => nodes(container, "TextInput").length > 0,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]?.props.spacing).toBe(8);
  // The attach button's circle (a modifier set on the menu's trigger), the field's rounded rectangle and Send's circle: three glass shapes of one container, in one row aligned at the bottom.
  const [row] = nodes(rows[0], "HStack");
  expect(row?.props).toMatchObject({ alignment: "bottom", spacing: 8 });
  expect(glassIn(rows[0]).length).toBe(2);
  // The chip is its own host, flat like every kit fill, and the notice is a surface, not glass; the strip is its own glass container.
  expect(nodes(tree, "SwiftHost")).toHaveLength(2);
});

test("the reply's strip is a shape of the row's one container: one host, the strip and the field each with an id, the system's glass morphing the strip out of the field on the container's spring (OWN-2, T13)", () => {
  useThemeKind("ios");
  const composer = mount(Composer, {
    text: "On my way",
    onChange: noop,
    placeholder: "Message",
    canSend: true,
    onSend: noop,
    sendLabel: "Send",
    strip: createElement(ReplyStrip, {
      name: "Mei",
      text: "Can you come?",
      count: 2,
      expand: { onPress: noop, label: "Show 2 reply suggestions" },
      replyingLabel: "Replying to Mei",
      onClose: noop,
      closeLabel: "Cancel reply",
    }),
  });
  composer.flush();
  const tree = composer.tree;
  // The strip draws nothing of its own: one host and one container hold the strip, the field and Send (the close button inside the strip is a host of its own, as every kit control is).
  expect(
    nodes(tree, "SwiftHost").filter(
      (host) => nodes(host, "GlassEffectContainer").length > 0,
    ),
  ).toHaveLength(1);
  expect(nodes(tree, "GlassEffectContainer")).toHaveLength(1);
  const ids = everyNode(tree).flatMap((node) =>
    modifiersOf(node)
      .filter((modifier) => modifier.$type === "glassEffectId")
      .map((modifier) => String(modifier.id)),
  );
  expect(ids.sort()).toEqual(["field", "strip"]);
  // The vertical stack holding them animates its changes on one spring.
  const [stack] = nodes(tree, "VStack");
  expect(
    modifiersOf(stack!).some((modifier) => modifier.$type === "animation"),
  ).toBe(true);
  // (The count is a glass chip of the strip's own container, the art director's decision, so the strip holds glass.)
  // Without a strip the container holds the row alone.
  const bare = mount(Composer, {
    text: "",
    onChange: noop,
    placeholder: "Message",
    canSend: false,
    onSend: noop,
    sendLabel: "Send",
  });
  bare.flush();
  expect(
    everyNode(bare.tree).filter((node) =>
      modifiersOf(node).some((modifier) => modifier.id === "strip"),
    ),
  ).toEqual([]);
  composer.unmount();
  bare.unmount();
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
    // The row's own shapes sit side by side in their container; none holds another.
    expect(glassIn(tree).length).toBeGreaterThan(0);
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
