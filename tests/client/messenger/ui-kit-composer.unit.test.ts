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
import { COMPOSER } from "../../../packages/client/messenger/src/ui/theme/composer";

// The kit's Composer (ui-library.md §7.10, ui.md 3.2): attach, the growing
// field and Send in one row, with the notices and what is attached above it
// (the reply's strip stands in the dock's slot). The field holds its text only (C145). The tests pin its rules, not its look.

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
      ["add", "send", "photo", "document", "location", "check"],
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

/**
 * The controls in the order they are drawn. On iOS the text view is React Native's, over the glass the host draws (it is drawn after
 * the host, and a screen reader reads by place: Attach, the field, Send); Android draws the row in its reading order.
 */
function drawnOrder(kind: ThemeKind, names: readonly string[]): string[] {
  if (!kind.startsWith("ios")) return [...names];
  const field = names.filter((name: string) => name === "Message");
  return [...names.filter((name: string) => name !== "Message"), ...field];
}

test("the row is the Attach menu, the field and Send, in that order, on both platforms; the field holds its text only and there is no microphone (C145)", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const names = controls(await drawOn(kind, {}));
    expect({ kind, names }).toEqual({
      kind,
      names: drawnOrder(kind, ["Attach", "Message", "Send"]),
    });
    expect(JSON.stringify(names)).not.toMatch(/mic|voice|record/iu);
  }
});

test("iOS: the row is one SwiftUI host of Liquid Glass and no glass container: (+), the field and Send are each a system glass shape, none drawn by the app (OWN-2); a container morphs its shapes to a new layout, which dragged (+) and Send off their line when the field collapsed on a send (C150)", async () => {
  for (const kind of IOS) {
    const tree = await drawOn(kind, { canSend: true });
    expect(nodes(tree, "SwiftHost")).toHaveLength(1);
    const [container] = nodes(tree, "SwiftHost");
    expect(nodes(tree, "GlassEffectContainer")).toHaveLength(0);
    // No React Native glass: the shapes are the host's own system glass.
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    const shapes = shapesOf(tree);
    // Three shapes, 8 pt apart, in the one container: the circle of (+), the field's rounded rectangle with the 22 pt corners, the circle of Send.
    expect(shapes.map((shape) => shape.shape)).toEqual([
      "circle",
      "roundedRectangle",
      "circle",
    ]);
    expect(shapes[1]?.cornerRadius).toBe(env.theme.radius.messageField);
    // What is tapped is interactive; Send is tinted with the accent while it can send.
    expect(shapes.map((shape) => shape.glass.interactive === true)).toEqual([
      true,
      false,
      true,
    ]);
    expect(shapes[2]?.glass.tint).toBe(env.theme.color.accent.fill);
    expect(shapes.every((shape) => shape.glass.variant === "regular")).toBe(
      true,
    );
    // Nothing is flat: no app fill, rim or shadow behind any of them.
    expect(
      everyNode(container).some((node: r<Node>) =>
        modifiersOf(node).some(
          (modifier) =>
            modifier.$type === "background" || modifier.$type === "shadow",
        ),
      ),
    ).toBe(false);
    // Attach is the system menu on a glass circle, Send the plain button on its glass.
    expect(iosStyleOf(nodes(tree, "SwiftMenu")[0]!)).toBe("plain");
    // Off, Send is plain glass with the arrow in the tertiary label, so it always reads as a shape.
    const idle = shapesOf(await drawOn(kind, {}))[2]!.glass;
    expect(idle.tint).toBeUndefined();
    expect(idle.interactive).toBeUndefined();
  }
});

/** A glass effect modifier as the composer draws it. */
type GlassShape = {
  shape: string;
  cornerRadius?: number;
  glass: { variant: string; interactive?: boolean; tint?: unknown };
};

/** The glass shapes of a drawn composer's row, in order: the menu trigger's circle (a prop of the menu's label, not a child), the field, Send. */
function shapesOf(tree: unknown) {
  const [menu] = nodes(tree, "SwiftMenu");
  const trigger = (
    (menu?.props.label as Node | undefined)?.props.circle as
      { $type: string }[] | undefined
  )?.filter((modifier) => modifier.$type === "glassEffect");
  return [
    ...(trigger ?? []),
    ...everyNode(nodes(tree, "SwiftHost")[0])
      .filter((node: r<Node>) =>
        modifiersOf(node).some((modifier) => modifier.$type === "glassEffect"),
      )
      .map((node: r<Node>) => modifierOf(node, "glassEffect")),
  ] as unknown as GlassShape[];
}

test("iOS: the field takes its own width, the row's less the buttons beside it and the gaps, so its words wrap at the capsule (DR-09)", async () => {
  // The text view's clip: the glass field's room, a React Native view over the glass (it clips the lines the field has not grown to).
  const widthOf = async (props: r<Record<string, unknown>>) =>
    styleOf(
      nodes(await drawOn("ios", props), "View").find(
        (view) => styleOf(view).overflow === "hidden",
      )!,
    ).width;
  const hit = 44;
  const gap = 8;
  // Before the row has laid out: the window less the margins it floats in. Attach and Send beside the text.
  const margins = 32;
  expect(await widthOf({})).toBe(
    env.window.width - margins - 2 * hit - 2 * gap,
  );
  // Without Attach the text has that room too.
  expect(await widthOf({ attach: undefined })).toBe(
    env.window.width - margins - hit - gap,
  );
});

test("Android: Material's pieces in a plain row: the Attach menu, the field on a tonal 56 dp capsule with its text only, Send filled once there is something to send (OWN-2)", async () => {
  for (const kind of ANDROID) {
    const tree = await drawOn(kind, { canSend: true });
    expect(nodes(tree, "SwiftHost")).toHaveLength(0);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    const buttons = nodes(tree, "IconButtonView");
    expect(buttons.map((button) => button.props.description)).toEqual(["Send"]);
    expect(buttons.map((button) => button.props.variant)).toEqual(["filled"]);
    // Empty, Send is a standard icon button switched off.
    const idle = nodes(await drawOn(kind, {}), "IconButtonView");
    expect(idle.map((button) => button.props.variant)).toEqual(["standard"]);
    expect(idle[0]?.props.disabled).toBe(true);
    expect(nodes(tree, "MenuButtonView")).toHaveLength(1);
    // The field is the conversation's quiet fill (a step the canvas shows, T12), 56 dp tall at one line with half of that as its corners, kept as it grows, and holds its text only.
    const capsule = nodes(tree, "View").find(
      (view) =>
        styleOf(view).backgroundColor ===
        env.theme.color.surface.conversation.quiet,
    );
    expect(capsule).toBeDefined();
    expect(styleOf(capsule!).borderRadius).toBe(COMPOSER.android.fieldRadius);
    expect(
      Number(styleOf(capsule!).paddingVertical) * 2 + env.theme.size.hit,
    ).toBe(COMPOSER.android.fieldHeight);
    expect(nodes(capsule, "TextInput")).toHaveLength(1);
    expect(nodes(capsule, "ComposeHost")).toHaveLength(0);
  }
});

test("Send is off until there is something to send, and sends only on a tap; typing sends nothing", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const calls: string[] = [];
    const props = {
      onChange: (value: string) => calls.push(`text:${value}`),
      onSend: () => calls.push("send"),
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
    expect(calls).toEqual(["text:Ok then"]);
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
    // The field says so on one truncated line (a text view's placeholder would wrap and make the row taller).
    expect(nodes(tree, "TextInput")).toHaveLength(0);
    expect(text(tree)).toContain("Sending is not available here");
    expect(
      nodes(tree, "Text").find((node) => text(node).includes("not available"))
        ?.props.numberOfLines,
    ).toBe(1);
    for (const label of ["Attach", "Send"])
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

test("the field holds its text only: its words run to the same padding on both sides, with no glyph or button inside it (C145, T18)", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const tree = await drawOn(kind, {});
    const style = styleOf(nodes(tree, "TextInput")[0]!);
    expect(style.paddingLeft).toBe(env.theme.spacing[4]);
    // No glyph inside the field: its words and placeholder run to the field's trailing inset, 12 (OWN-2, OWN-3, T18).
    expect(style.paddingRight).toBe(env.theme.spacing[3]);
    expect(controls(tree)).not.toContain("Refine with a prompt");
  }
});

test("a chat that takes no kind of attachment has no Attach button", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const bare = await drawOn(kind, {
      attach: { label: "Attach", items: [], onSelect: noop },
    });
    expect({ kind, names: controls(bare) }).toEqual({
      kind,
      names: drawnOrder(kind, ["Message", "Send"]),
    });
    const noAttach = await drawOn(kind, { attach: undefined });
    expect(controls(noAttach)).not.toContain("Attach");
  }
});

test("while the Ask field is in use the row is hidden but stays mounted", async () => {
  for (const kind of [...IOS, ...ANDROID]) {
    const shown = await drawOn(kind, {});
    const asking = await drawOn(kind, { asking: true });
    const rowOf = (tree: unknown) =>
      nodes(tree, "View").find(
        (view) =>
          nodes(view, "TextInput").length > 0 && "display" in styleOf(view),
      );
    expect(rowOf(shown)).toBeUndefined();
    expect(styleOf(rowOf(asking)!).display).toBe("none");
    // The field stays in the tree, with its draft and host.
    expect(nodes(asking, "TextInput")).toHaveLength(1);
  }
});

test("a waiting send is the kit's snackbar with a button that delivers it now; a refusal is a red callout (T17, UL-75)", async () => {
  const tried: string[] = [];
  for (const kind of [...IOS, ...ANDROID]) {
    const tree = await drawOn(kind, {
      notices: [
        {
          key: "queued",
          tone: "warning",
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
    // The snackbar's words are drawn on iOS; Android shows them through Compose's host (`InlineSnackbar`'s own test).
    if (IOS.includes(kind))
      expect(text(tree).replaceAll("\u00a0", " ")).toContain(
        "Waiting for network · 1 queued",
      );
    else expect(nodes(tree, "SnackbarHost")).toHaveLength(1);
    // A callout's last two words are tied with a no-break space (AD0-52): read as a person reads them.
    expect(text(tree).replaceAll("\u00a0", " ")).toContain(
      "WhatsApp cannot take it",
    );
    // Only the refusal is a callout (a live region); the wait is the snackbar, which has no glyph and no card.
    const live = nodes(tree, "View").filter(
      (view) => view.props.accessibilityLiveRegion === "polite",
    );
    expect(live).toHaveLength(1);
    expect(
      nodes(tree, "Icon").some((icon) => icon.props.name === "clock"),
    ).toBe(false);
    // iOS draws the snackbar's action as a native button; Android's lives in Compose's host (`InlineSnackbar`'s own test).
    if (IOS.includes(kind))
      (pressable(tree, "Try sending now").props.onPress as () => void)();
  }
  expect(tried).toHaveLength(IOS.length);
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
  const changes: Record<string, unknown>[] = [
    { text: "Ok" },
    { placeholder: "Sending is not available here" },
    { disabled: true },
    { canSend: true },
    { sendLabel: "Reply" },
    { attach: { label: "Add", items: ITEMS, onSelect: noop } },
    { attach: { label: "Attach", items: ITEMS.slice(0, 1), onSelect: noop } },
    { attach: undefined },
    {
      attachment: {
        label: "Location",
        icon: "location",
        accessibilityLabel: "Remove attachment",
        onRemove: noop,
      },
    },
    { notices: [{ key: "n", tone: "warning", text: "Waiting" }] },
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
