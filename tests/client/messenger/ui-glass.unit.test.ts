import { expect, test } from "bun:test";
import "./native-conversation.support";
import {
  createElement,
  draw,
  everyNode,
  load,
  loadSource,
  modifiersOf,
  nodes,
  useThemeKind,
  type Node,
} from "./ui.support";

// The glass audit (NU-15, ui.md 1.6): glass is for the floating pieces the
// system has no component for. It is never drawn on content, never inside other
// glass, and glass that sits together shares one container.

const ComposerView = await loadSource(
  "features/composer/components/ComposerView.tsx",
  "ComposerView",
);
const CollapsedStrip = await loadSource(
  "features/conversation/components/CollapsedStrip.tsx",
  "CollapsedStrip",
);
const GlassSurface = await load("components/GlassSurface.tsx", "GlassSurface");
const ListGroup = await load("components/ListGroup.tsx", "ListGroup");
const ListRow = await load("components/ListRow.tsx", "ListRow");
const PlanCard = await load("components/PlanCard.tsx", "PlanCard");
const CardRow = await load("components/CardRow.tsx", "CardRow");
const Chip = await load("components/Chip.tsx", "Chip");
const Badge = await load("components/Badge.tsx", "Badge");
const Avatar = await load("components/Avatar.tsx", "Avatar");
const IconTile = await load("components/IconTile.tsx", "IconTile");
const SectionHeader = await load(
  "components/SectionHeader.tsx",
  "SectionHeader",
);
const FieldRow = await load("components/FieldRow.tsx", "FieldRow");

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

const PIECES = {
  strip: createElement(CollapsedStrip, {
    name: "Mum",
    text: "Lunch at 12",
    count: 2,
    onExpand: noop,
    onClose: noop,
  }),
};

/** A composer with every piece that floats above its row: the strip, a notice, an attachment and a reply. */
function stacked(strip: unknown = PIECES.strip) {
  return draw(ComposerView, {
    model: {
      network: "whatsapp",
      text: "",
      replyTo: null,
      state: { kind: "queued", reason: "offline" },
      canSend: false,
      sends: true,
      canReply: true,
      attachChoices: ["photo"],
      replyProblem: null,
      attachProblem: null,
      attachment: { location: { latitudeE6: 1, longitudeE6: 2 } },
      setText: noop,
      attach: noop,
      removeAttachment: noop,
      send: noop,
      retry: noop,
      selectReply: noop,
      cancelReply: noop,
    },
    reply: { name: "Mum", text: "Lunch at 12" },
    attach: createElement("View", { testID: "attach-menu" }),
    onRefine: noop,
    strip,
  });
}

test("the pieces above the composer's row are one glass group: the strip, the notice, what is attached and the reply", () => {
  useThemeKind("ios");
  const tree = stacked();
  const containers = nodes(tree, "GlassContainer");
  expect(containers).toHaveLength(1);
  const views = nodes(tree, "GlassView");
  expect(views).toHaveLength(4);
  // Every one of them is inside that container, 8 pt apart.
  expect(nodes(containers[0], "GlassView")).toHaveLength(4);
  expect(containers[0]?.props.style).toEqual({ gap: 8 });
  // The row is a group of its own in its SwiftUI host, outside the container.
  expect(nodes(tree, "GlassEffectContainer")).toHaveLength(1);
  expect(nodes(containers[0], "GlassEffectContainer")).toHaveLength(0);
});

test("a group is drawn only while it has a piece, because its container takes touches in its gaps", () => {
  useThemeKind("ios");
  const bare = draw(ComposerView, {
    model: {
      network: "whatsapp",
      text: "",
      replyTo: null,
      state: { kind: "none" },
      canSend: false,
      sends: true,
      canReply: true,
      attachChoices: [],
      replyProblem: null,
      attachProblem: null,
      attachment: null,
      setText: noop,
      attach: noop,
      removeAttachment: noop,
      send: noop,
      retry: noop,
      selectReply: noop,
      cancelReply: noop,
    },
    reply: null,
    attach: createElement("View", { testID: "attach-menu" }),
    onRefine: noop,
    strip: null,
  });
  expect(nodes(bare, "GlassContainer")).toHaveLength(0);
  expect(nodes(bare, "GlassView")).toHaveLength(0);
});

test("no glass is drawn inside other glass, in the composer on either platform", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const tree = stacked();
    expect(glassIn(tree).length).toBeGreaterThan(4);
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
      draw(ListGroup, {
        footer: "Options follow what WhatsApp supports.",
        children: createElement(ListRow, {
          title: "WhatsApp",
          subtitle: "+60 12-345 6789",
          value: "Linked",
          chevron: true,
          leading: createElement(IconTile, { icon: "whatsapp", tone: "tint" }),
          onPress: noop,
        }),
      }),
      draw(PlanCard, {
        name: "Space",
        price: "[PRICE]",
        period: "/ month",
        features: ["Up to [N] members"],
        choice: { selected: true, onSelect: noop },
      }),
      draw(CardRow, { position: "middle", children: "row" }),
      draw(Chip, { label: "Yours", tone: "tint" }),
      draw(Badge, { count: 3 }),
      draw(Avatar, { name: "Mum", size: 52, network: "whatsapp" }),
      draw(SectionHeader, { title: "Memories" }),
      draw(FieldRow, {
        label: "Name",
        value: "",
        onChangeText: noop,
      }),
    ];
    for (const tree of content) expect(glassIn(tree)).toEqual([]);
  }
});
