import { expect, test } from "bun:test";
import {
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";
import { iosStyleOf, noop } from "./ui-kit.support";

// The kit's Composer (ui-library.md §7.10, ui.md 3.2): attach, the growing
// field, refine and Send in one row, with the reply's strip, the notices and
// what is attached above it. The tests pin its rules, not its look.

const Composer = await load("domain/conversation/Composer.tsx", "Composer");

const ITEMS = [
  { key: "photo", label: "Photo", icon: "photo" },
  { key: "file", label: "File", icon: "document" },
  { key: "location", label: "Location", icon: "location" },
];

const BASE = {
  text: "",
  onChange: noop,
  placeholder: "Message",
  canSend: false,
  onSend: noop,
  sendLabel: "Send",
  attach: { label: "Attach", items: ITEMS, onSelect: noop },
  refine: { label: "Refine with a prompt", onPress: noop },
};

const IOS: readonly ThemeKind[] = ["ios", "ios-dark"];
const ANDROID: readonly ThemeKind[] = ["android", "android-dark"];

/** Draws the composer on a platform, with the Android symbols the module's views take already drawn. */
async function drawOn(
  kind: ThemeKind,
  props: r<Record<string, unknown>>,
): Promise<unknown> {
  useThemeKind(kind);
  const android = kind.startsWith("android");
  env.system.os = android ? "android" : "ios";
  if (android) {
    await warmRoles(
      ["add", "send", "wand", "photo", "document", "location", "check"],
      env.theme.color.text.primary,
    );
    await warmRoles(["close", "photo"], env.theme.color.text.primary);
  }
  const tree = draw(Composer, { ...BASE, ...props });
  env.system.os = "ios";
  return tree;
}

/** The drawn tree as text, without functions, so two drawings can be compared (a ref in it is drawn once). */
function shape(tree: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(tree, (_key, value: unknown) => {
    if (typeof value !== "object" || value === null) return value;
    if (seen.has(value)) return "[again]";
    seen.add(value);
    return value;
  });
}

/** The names a screen reader gives the row's controls, in the order they are drawn. */
function controls(tree: unknown): string[] {
  const names = new Set([
    "SwiftMenu",
    "SwiftButton",
    "MenuButtonView",
    "IconButtonView",
    "TextInput",
  ]);
  return everyNode(tree)
    .filter((node: r<Node>) => names.has(String(node.type)))
    .flatMap((node: r<Node>) => {
      if (node.type === "TextInput")
        return [String(node.props.accessibilityLabel)];
      if (node.type === "MenuButtonView" || node.type === "IconButtonView")
        return [String(node.props.description)];
      const label = modifiersOf(node).find(
        (modifier) => modifier.$type === "accessibilityLabel",
      )?.label;
      // A menu item has words of its own and no label.
      return typeof label === "string" ? [label] : [];
    });
}

test("the row is the Attach menu, the field, the refine glyph and Send, in that order, on both platforms; there is no microphone", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const names = controls(await drawOn(kind, {}));
    expect({ kind, names }).toEqual({
      kind,
      names: ["Attach", "Message", "Refine with a prompt", "Send"],
    });
    expect(JSON.stringify(names)).not.toMatch(/mic|voice|record/iu);
  }
});

test("iOS: the row is one SwiftUI host and one container; Send is the prominent button, Attach and the glyph are not prominent, and the field is an opaque inset", async () => {
  for (const kind of IOS) {
    const tree = await drawOn(kind, { canSend: true });
    expect(nodes(tree, "SwiftHost")).toHaveLength(1);
    expect(nodes(tree, "GlassEffectContainer")).toHaveLength(1);
    // No React Native glass: the capsule behind the field is the host's own glass.
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    const styles = nodes(tree, "SwiftButton")
      .filter((button) => !("label" in button.props))
      .map((button) => iosStyleOf(button));
    expect(styles).toEqual(["plain", "prominent"]);
    // Attach is the system menu on the kit's flat circle, not the system's glass button (AD1-1).
    expect(iosStyleOf(nodes(tree, "SwiftMenu")[0]!)).toBe("plain");
    // The field is an opaque inset capsule of the host's own, never glass: text scrolled behind it must not read through (AD1-26).
    const [capsule] = nodes(tree, "HStack").filter((stack) =>
      modifiersOf(stack).some((modifier) => modifier.$type === "background"),
    );
    expect(capsule).toBeDefined();
    expect(
      modifiersOf(capsule!).some(
        (modifier) => modifier.$type === "glassEffect",
      ),
    ).toBe(false);
    expect(modifierOf(capsule!, "background").style).toBe(
      env.theme.color.surface.screen.inset,
    );
    expect(
      nodes(capsule, "SwiftButton").every(
        (button) =>
          iosStyleOf(button) !== "quiet" && iosStyleOf(button) !== "prominent",
      ),
    ).toBe(true);
  }
});

test("iOS: the field takes its own width, the row's less the buttons beside it and the gaps, so its words wrap at the capsule (DR-09)", async () => {
  const widthOf = async (props: r<Record<string, unknown>>) =>
    styleOf(
      nodes(
        nodes(await drawOn("ios", props), "SwiftRNHostView")[0],
        "View",
      )[0]!,
    ).width;
  const hit = 44;
  const gap = 8;
  // Before the row has laid out: the window less the margins it floats in. Attach, the glyph and Send beside the text.
  const margins = 24;
  expect(await widthOf({})).toBe(
    env.window.width - margins - 3 * hit - 2 * gap,
  );
  // Without the glyph, or without Attach, the text has that room too.
  expect(await widthOf({ refine: undefined })).toBe(
    env.window.width - margins - 2 * hit - 2 * gap,
  );
  expect(await widthOf({ attach: undefined, refine: undefined })).toBe(
    env.window.width - margins - hit - gap,
  );
});

test("Android: Material's pieces in a plain row: the Attach menu, the field on a tonal capsule with the glyph inside it, Send filled", async () => {
  for (const kind of ANDROID) {
    const tree = await drawOn(kind, { canSend: true });
    expect(nodes(tree, "SwiftHost")).toHaveLength(0);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    const buttons = nodes(tree, "IconButtonView");
    expect(buttons.map((button) => button.props.description)).toEqual([
      "Refine with a prompt",
      "Send",
    ]);
    expect(buttons.map((button) => button.props.variant)).toEqual([
      "standard",
      "filled",
    ]);
    expect(nodes(tree, "MenuButtonView")).toHaveLength(1);
    // The field and the glyph share the capsule, which is the inset surface.
    const capsule = nodes(tree, "View").find(
      (view) =>
        styleOf(view).backgroundColor === env.theme.color.surface.screen.inset,
    );
    expect(capsule).toBeDefined();
    expect(nodes(capsule, "TextInput")).toHaveLength(1);
    expect(nodes(capsule, "ComposeHost")).toHaveLength(1);
  }
});

test("Send is off until there is something to send, and sends only on a tap; typing and the glyph send nothing", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const calls: string[] = [];
    const props = {
      onChange: (value: string) => calls.push(`text:${value}`),
      onSend: () => calls.push("send"),
      refine: {
        label: "Refine with a prompt",
        onPress: () => calls.push("refine"),
      },
    };
    const idle = pressable(await drawOn(kind, props), "Send");
    expect({ kind, disabled: idle.props.disabled }).toEqual({
      kind,
      disabled: true,
    });
    const tree = await drawOn(kind, { ...props, text: "Ok", canSend: true });
    const send = pressable(tree, "Send");
    expect(send.props.disabled).toBe(false);
    (nodes(tree, "TextInput")[0]?.props.onChangeText as (v: string) => void)(
      "Ok then",
    );
    (pressable(tree, "Refine with a prompt").props.onPress as () => void)();
    expect(calls).toEqual(["text:Ok then", "refine"]);
    (send.props.onPress as () => void)();
    expect(calls.at(-1)).toBe("send");
  }
});

test("the field names itself by its placeholder, shows the draft, and grows with it", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const tree = await drawOn(kind, { text: "Ok then" });
    const [field] = nodes(tree, "TextInput");
    expect(field?.props).toMatchObject({
      accessibilityLabel: "Message",
      placeholder: "Message",
      value: "Ok then",
      multiline: true,
      editable: true,
    });
    // With the padding around it, which a touch reaches too, at least a touch target tall; it stops growing at six lines.
    const style = styleOf(field!);
    const slop = field?.props.hitSlop as { top: number; bottom: number };
    expect(Number(style.minHeight) + slop.top + slop.bottom).toBe(
      env.theme.size.hit,
    );
    expect(Number(style.maxHeight)).toBeGreaterThan(Number(style.minHeight));
  }
});

test("a composer that is disabled has an uneditable field and every button off, Attach included, which then opens nothing", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const tree = await drawOn(kind, {
      disabled: true,
      canSend: true,
      placeholder: "Sending is not available here",
    });
    expect(nodes(tree, "TextInput")[0]?.props).toMatchObject({
      editable: false,
      placeholder: "Sending is not available here",
    });
    for (const label of ["Attach", "Refine with a prompt", "Send"])
      expect({
        kind,
        label,
        disabled: pressable(tree, label).props.disabled,
      }).toEqual({ kind, label, disabled: true });
    // The menu is gone: Attach is the plain button, switched off.
    expect(nodes(tree, "SwiftMenu")).toHaveLength(0);
    expect(nodes(tree, "MenuButtonView")).toHaveLength(0);
  }
});

test("the Attach menu offers what the chat takes, and choosing an item gives back its key", async () => {
  const chosen: string[] = [];
  const attach = {
    label: "Attach",
    items: ITEMS,
    onSelect: (key: string) => chosen.push(key),
  };
  const ios = await drawOn("ios", { attach });
  const items = nodes(nodes(ios, "SwiftMenu")[0], "SwiftButton");
  expect(items.map((item) => item.props.label)).toEqual([
    "Photo",
    "File",
    "Location",
  ]);
  for (const item of items) (item.props.onPress as () => void)();
  expect(chosen).toEqual(["photo", "file", "location"]);
  chosen.length = 0;
  const android = await drawOn("android", { attach });
  const [menu] = nodes(android, "MenuButtonView");
  expect(
    (menu?.props.items as { key: string; label: string }[]).map(
      (item) => item.label,
    ),
  ).toEqual(["Photo", "File", "Location"]);
  (menu?.props.onItemChosen as (event: unknown) => void)({
    nativeEvent: { key: "file" },
  });
  expect(chosen).toEqual(["file"]);
});

test("the field's words run up to the refine glyph, keeping a small gap, not the field's side padding; with no glyph the padding is the same both sides (AD4-15)", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const style = async (props: r<Record<string, unknown>>) =>
      styleOf(nodes(await drawOn(kind, props), "TextInput")[0]!);
    const withGlyph = await style({});
    expect(withGlyph.paddingLeft).toBe(env.theme.spacing[4]);
    expect(withGlyph.paddingRight).toBe(env.theme.spacing[1]);
    const bare = await style({ refine: undefined });
    expect(bare.paddingRight).toBe(env.theme.spacing[4]);
  }
});

test("a chat that takes no kind of attachment has no Attach button, and no refine means no glyph", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const bare = await drawOn(kind, {
      attach: { label: "Attach", items: [], onSelect: noop },
      refine: undefined,
    });
    expect({ kind, names: controls(bare) }).toEqual({
      kind,
      names: ["Message", "Send"],
    });
    const noAttach = await drawOn(kind, { attach: undefined });
    expect(controls(noAttach)).not.toContain("Attach");
    expect(controls(noAttach)).toContain("Refine with a prompt");
  }
});

test("while the Ask field is in use the row is hidden but stays mounted, and what is above it stays", async () => {
  const strip = { type: "View", props: { testID: "reply-strip" } };
  for (const kind of [...IOS, ...ANDROID]) {
    const shown = await drawOn(kind, { strip });
    const asking = await drawOn(kind, { strip, asking: true });
    const rowOf = (tree: unknown) =>
      nodes(tree, "View").find(
        (view) =>
          nodes(view, "TextInput").length > 0 && "display" in styleOf(view),
      );
    expect(rowOf(shown)).toBeUndefined();
    expect(styleOf(rowOf(asking)!).display).toBe("none");
    // The field stays in the tree, with its draft and host.
    expect(nodes(asking, "TextInput")).toHaveLength(1);
    expect(
      nodes(asking, "View").some((view) => view.props.testID === "reply-strip"),
    ).toBe(true);
  }
});

test("the notices are callouts: a waiting send has a button that delivers it now, a refusal is red", async () => {
  const tried: string[] = [];
  for (const kind of [...IOS, ...ANDROID]) {
    const tree = await drawOn(kind, {
      notices: [
        {
          key: "queued",
          tone: "warning",
          icon: "clock",
          text: "Waiting for network · 1 queued",
          action: {
            label: "Try now",
            accessibilityLabel: "Try sending now",
            onPress: () => tried.push("now"),
          },
        },
        {
          key: "refused",
          tone: "destructive",
          text: "WhatsApp cannot take it",
        },
      ],
    });
    expect(text(tree).replaceAll("\u00a0", " ")).toContain(
      "Waiting for network · 1 queued",
    );
    expect(text(tree).replaceAll("\u00a0", " ")).toContain(
      "WhatsApp cannot take it",
    );
    const live = nodes(tree, "View").filter(
      (view) => view.props.accessibilityLiveRegion === "polite",
    );
    expect(live).toHaveLength(2);
    (pressable(tree, "Try sending now").props.onPress as () => void)();
  }
  expect(tried).toHaveLength(IOS.length + ANDROID.length);
});

test("what is attached is a chip whose press takes it off", async () => {
  const removed: string[] = [];
  for (const kind of [...IOS, ...ANDROID]) {
    const tree = await drawOn(kind, {
      attachment: {
        label: "Photo: lunch.jpg",
        icon: "photo",
        accessibilityLabel: "Remove attachment: Photo: lunch.jpg",
        onRemove: () => removed.push(kind),
      },
    });
    (
      pressable(tree, "Remove attachment: Photo: lunch.jpg").props
        .onPress as () => void
    )();
  }
  expect(removed).toEqual([...IOS, ...ANDROID]);
});

test("every visual prop of Composer changes what it draws, on both platforms", async () => {
  const strip = { type: "View", props: { testID: "reply-strip" } };
  const changes: Record<string, unknown>[] = [
    { text: "Ok" },
    { placeholder: "Sending is not available here" },
    { disabled: true },
    { canSend: true },
    { sendLabel: "Reply" },
    { attach: { label: "Add", items: ITEMS, onSelect: noop } },
    { attach: { label: "Attach", items: ITEMS.slice(0, 1), onSelect: noop } },
    { attach: undefined },
    { refine: { label: "Refine", onPress: noop } },
    { refine: undefined },
    {
      attachment: {
        label: "Location",
        icon: "location",
        accessibilityLabel: "Remove attachment",
        onRemove: noop,
      },
    },
    { notices: [{ key: "n", tone: "warning", text: "Waiting" }] },
    { strip },
    { asking: true },
  ];
  for (const kind of [...IOS, ...ANDROID]) {
    const plain = shape(await drawOn(kind, {}));
    for (const change of changes)
      expect({
        kind,
        change: Object.keys(change),
        same: shape(await drawOn(kind, change)) === plain,
      }).toEqual({ kind, change: Object.keys(change), same: false });
  }
});
