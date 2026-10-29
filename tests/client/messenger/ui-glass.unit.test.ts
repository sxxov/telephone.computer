import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifiersOf,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Node,
} from "./ui.support";

// The glass audit (NU-15, ui.md 1.6): glass is for the floating pieces the
// system has no component for. It is never drawn on content, never inside other
// glass, and glass that sits together shares one container.

const Composer = await load("domain/conversation/Composer.tsx", "Composer");
const ComposerDock = await load(
  "domain/conversation/Floating.tsx",
  "ComposerDock",
);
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

/** The composer in the dock as the conversation puts them together: the reply's strip stands in the dock's slot, not in the composer. */
function docked(strip: unknown, composer: r<Record<string, unknown>>) {
  return {
    bottom: 0,
    onHeight: noop,
    dimmed: false,
    strip,
    children: createElement(Composer, composer),
  };
}

/** A composer with every piece that floats above its row: the reply's strip (a stand-in of the conversation's), a notice and an attachment. */
function stacked(over: r<Record<string, unknown>> = {}) {
  const { strip, ...rest } = over;
  // A draft, so Send is the enabled glass (a disabled control is the flat disabled look, AD0-10).
  return draw(
    ComposerDock,
    docked(
      strip === undefined
        ? createElement("View", { testID: "reply-strip" })
        : strip,
      {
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
        notices: [
          {
            key: "queued",
            tone: "warning",
            text: "Waiting for network · 1 queued",
          },
        ],
        attachment: {
          label: "Location",
          icon: "location",
          accessibilityLabel: "Remove attachment: Location",
          onRemove: noop,
        },
        ...rest,
      },
    ),
  );
}

test("the composer's row is one group in one SwiftUI host and no glass container; its three shapes are the system's glass, the pieces above it are their own host (OWN-2, T16)", () => {
  useThemeKind("ios");
  const tree = stacked();
  // React Native glass is not used: the row is one SwiftUI group.
  expect(nodes(tree, "GlassContainer")).toHaveLength(0);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  // The row's own container is the one whose group stands on the row's bottom; the text view is React Native's, over the glass.
  const rows = nodes(tree, "SwiftHost").filter((host) =>
    nodes(host, "HStack").some((group) => group.props.alignment === "bottom"),
  );
  expect(rows).toHaveLength(1);
  expect(nodes(rows[0], "GlassEffectContainer")).toHaveLength(0);
  expect(nodes(tree, "TextInput")).toHaveLength(1);
  // The attach button's circle (a modifier set on the menu's trigger), the field's rounded rectangle and Send's circle: three glass shapes of one container, in one row aligned at the bottom.
  const [row] = nodes(rows[0], "HStack");
  expect(row?.props).toMatchObject({ alignment: "bottom", spacing: 8 });
  expect(glassIn(rows[0]).length).toBe(2);
  // The chip is its own host, flat like every kit fill, and the notice (the wait for the network, UL-75) is a host of its own: a
  // glass capsule beside the row's container, never inside it; the strip is its own glass container.
  expect(nodes(tree, "SwiftHost")).toHaveLength(3);
  expect(
    nodes(tree, "SwiftHost").filter(
      (host) => nodes(host, "GlassEffectContainer").length > 0,
    ),
  ).toHaveLength(1);
});

test("the dock hands the composer one value for the field's growth: the first read is set at once, a new line is one move of it, and the row's own layout height stays one line (C150)", () => {
  useThemeKind("ios");
  const writes: number[] = [];
  const grown = {
    value: 0,
    get: () => grown.value,
    set: (to: number) => {
      writes.push(to);
      grown.value = to;
    },
  };
  const moving = {
    value: false,
    get: () => moving.value,
    set: (to: boolean) => (moving.value = to),
  };
  const withText = (text: string) => ({
    ...docked(undefined, {
      text,
      onChange: noop,
      placeholder: "Message",
      canSend: true,
      onSend: noop,
      sendLabel: "Send",
    }),
    field: { grown, moving },
  });
  const dock = mount(ComposerDock, withText("On my way"));
  dock.flush();
  const line = env.theme.textStyle.body.rn.lineHeight;
  // The field opened at one line: nothing to grow by, and nothing animates.
  expect(grown.value).toBe(0);
  const copy = () =>
    nodes(dock.tree, "Text").find(
      (node) => node.props.onTextLayout !== undefined,
    );
  // The text view's clip ends where the last line's room does, so the line the field has not grown to is not seen under the last.
  const clip = nodes(dock.tree, "View").find(
    (node) => styleOf(node).overflow === "hidden",
  );
  expect(styleOf(clip!).bottom).toBe((env.theme.size.hit - line) / 2);
  // The field reads its room, then a hidden copy of the words says three lines: the field grows by two, as one write.
  const roomOf = nodes(dock.tree, "View").find(
    (node) =>
      typeof node.props.onLayout === "function" &&
      styleOf(node).paddingVertical !== undefined,
  );
  (roomOf?.props.onLayout as (event: unknown) => void)({
    nativeEvent: { layout: { width: 300 } },
  });
  dock.flush();
  const probe = copy();
  expect(probe).toBeDefined();
  (probe?.props.onTextLayout as (event: unknown) => void)({
    nativeEvent: { lines: [{}, {}, {}] },
  });
  dock.flush();
  expect(grown.value).toBe(2 * line);
  // The same lines told again by a later render start nothing: a spring on its way is never restarted from rest, which stalled the
  // collapse for frames at a time (C150, W4-COMPOSER-3).
  const before = writes.length;
  dock.update(withText("On my way"));
  dock.flush();
  dock.update(withText("On my way"));
  dock.flush();
  expect(writes).toHaveLength(before);
  // A send clears the text: the field's room goes with it, in one write at the tap, to the one-line height, with no wait for the text view's own
  // report of its content.
  dock.update(withText(""));
  dock.flush();
  expect(writes.slice(before)).toEqual([0]);
  expect(grown.value).toBe(0);
  dock.unmount();
});

test("the reply's strip is a glass host of its own above the row, so the row's host and the composer's frame never change with it (UL-71-PUSH-5 N1)", () => {
  useThemeKind("ios");
  const composer = mount(
    ComposerDock,
    docked(
      createElement(ReplyStrip, {
        name: "Mei",
        text: "Can you come?",
        count: 2,
        expand: { onPress: noop, label: "Show 2 reply suggestions" },
        replyingLabel: "Replying to Mei",
        onClose: noop,
        closeLabel: "Cancel reply",
      }),
      {
        text: "On my way",
        onChange: noop,
        placeholder: "Message",
        canSend: true,
        onSend: noop,
        sendLabel: "Send",
      },
    ),
  );
  composer.flush();
  const tree = composer.tree;
  // One glass container, the strip's, above; the row's host holds glass shapes and no container (the close button inside the strip is a host of its own, as every kit control is).
  expect(
    nodes(tree, "SwiftHost").filter(
      (host) => nodes(host, "GlassEffectContainer").length > 0,
    ),
  ).toHaveLength(1);
  expect(nodes(tree, "GlassEffectContainer")).toHaveLength(1);
  // Nothing is shared between them: no id for the system to morph one shape into the other, and the row's host holds no stack
  // whose height follows the strip, so the strip's coming and going cannot move the field.
  const ids = everyNode(tree).filter((node) =>
    modifiersOf(node).some((modifier) => modifier.$type === "glassEffectId"),
  );
  expect(ids).toEqual([]);
  expect(nodes(tree, "VStack")).toEqual([]);
  // Without a strip there is no container: the row alone is glass shapes in a host.
  const bare = mount(
    ComposerDock,
    docked(null, {
      text: "",
      onChange: noop,
      placeholder: "Message",
      canSend: false,
      onSend: noop,
      sendLabel: "Send",
    }),
  );
  bare.flush();
  expect(nodes(bare.tree, "GlassEffectContainer")).toHaveLength(0);
  composer.unmount();
  bare.unmount();
});

test("a composer with nothing above its row draws one host and no container", () => {
  useThemeKind("ios");
  const bare = stacked({ strip: null, notices: [], attachment: undefined });
  expect(nodes(bare, "SwiftHost")).toHaveLength(1);
  expect(nodes(bare, "GlassEffectContainer")).toHaveLength(0);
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
