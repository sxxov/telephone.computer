import { expect, test } from "bun:test";
import {
  call,
  draw,
  glyphs,
  labelled,
  loadSource,
  nodes,
  styleOf,
  symbols,
  text,
  env,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { onAndroid, onIos } from "./native-conversation.support";
import {
  createElement,
  mount,
  modifierOf,
  modifiersOf,
  pressable,
  pressedStyle,
  render,
} from "./ui.support";

const ComposerView = await loadSource(
  "features/composer/components/ComposerView.tsx",
  "ComposerView",
);
const { warmNativeSymbols } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const AttachMenu = await loadSource(
  "features/composer/components/AttachMenu.tsx",
  "AttachMenu",
);

// The floating composer (ui.md 3.2): attach, the field with the refine wand,
// Send; the reply bar, what is attached and what the person is told. No mic.

function view(
  model: r<Record<string, unknown>> = {},
  props: r<Record<string, unknown>> = {},
  kind: "ios-glass" | "android" = "ios-glass",
) {
  const calls: string[] = [];
  const built = {
    network: "whatsapp",
    text: "",
    replyTo: null,
    state: { kind: "none" },
    canSend: false,
    sends: true,
    canReply: true,
    attachChoices: ["photo", "file", "location"],
    replyProblem: null,
    attachProblem: null,
    attachment: null,
    setText: (value: string) => calls.push(`text:${value}`),
    attach: (choice: string) => calls.push(`attach:${choice}`),
    removeAttachment: () => calls.push("remove-attachment"),
    send: () => calls.push("send"),
    retry: () => calls.push("retry"),
    selectReply: () => calls.push("select-reply"),
    cancelReply: () => calls.push("cancel-reply"),
    ...model,
  };
  useThemeKind(kind);
  const tree = draw(ComposerView, {
    model: built,
    attach: createElement("View", { testID: "attach-menu" }),
    onRefine: () => calls.push("refine"),
    strip: null,
    ...props,
  });
  return { tree, calls };
}

const button = (tree: unknown, label: string): Node => {
  const found = labelled(tree, label)[0];
  if (found === undefined) throw new Error(`No ${label}`);
  return found;
};

test("the composer is the attach menu, the field with the wand inside it, and Send; there is no microphone", () => {
  const { tree } = view();
  const labels = nodes(tree, "Pressable")
    .map((node) => node.props.accessibilityLabel)
    .concat(
      nodes(tree, "TextInput").map((node) => node.props.accessibilityLabel),
    );
  expect(labels).toEqual(["Refine with a prompt", "Send", "Message"]);
  // The attach menu is the platform's own control, given to the row in the first place.
  expect(nodes(tree, "View").map((node) => node.props.testID)).toContain(
    "attach-menu",
  );
  expect(glyphs(tree)).toEqual(["wand", "send"]);
  expect(JSON.stringify(labels)).not.toMatch(/mic|voice|record/iu);
  const field = nodes(tree, "TextInput")[0]!;
  expect(field.props).toMatchObject({
    placeholder: "Message",
    multiline: true,
    editable: true,
    value: "",
  });
  expect(styleOf(field)).toMatchObject({ fontSize: 17, lineHeight: 22 });
});

test("Send is disabled until there is something to send, and sends only on a tap", () => {
  const empty = view();
  const send = button(empty.tree, "Send");
  expect(send.props.disabled).toBe(true);
  expect(send.props.accessibilityState).toEqual({ disabled: true });
  expect(glyphs(send)).toEqual(["send"]);
  const ready = view({ text: "Ok", canSend: true });
  const enabled = button(ready.tree, "Send");
  expect(enabled.props.disabled).toBe(false);
  // Nothing is sent by typing, by the wand or by the attach button.
  call(nodes(ready.tree, "TextInput")[0]!, "onChangeText", "Ok then");
  call(button(ready.tree, "Refine with a prompt"), "onPress");
  expect(ready.calls).toEqual(["text:Ok then", "refine"]);
  call(enabled, "onPress");
  expect(ready.calls.at(-1)).toBe("send");
});

test("every control is a full touch target: 44 pt on iOS, 48 dp on Android", () => {
  // iOS: the wand is a borderless button whose symbol stands in a frame of at least 44; Send is a round glass
  // button whose symbol's 30 pt box the system pads to the 44 pt circle, as tall as the field beside it.
  const { tree } = view({ text: "x", canSend: true });
  const framesOf = (label: string) =>
    nodes(button(tree, label).props.native as Node, "SwiftImage").flatMap(
      (image) =>
        modifiersOf(image).filter((modifier) => modifier.$type === "frame"),
    );
  expect(framesOf("Refine with a prompt")).toEqual([
    { $type: "frame", minWidth: 44, minHeight: 44 },
  ]);
  expect(framesOf("Send")).toEqual([{ $type: "frame", width: 30, height: 30 }]);
  // The text field is at least 44 high and grows with what is typed.
  expect(styleOf(nodes(tree, "TextInput")[0]!).minHeight).toBe(44);
  // Android: 48 dp.
  const android = view({ text: "x", canSend: true }, {}, "android");
  for (const label of ["Refine with a prompt", "Send"])
    expect(styleOf(button(android.tree, label))).toMatchObject({
      width: 48,
      height: 48,
    });
  expect(styleOf(nodes(android.tree, "TextInput")[0]!).minHeight).toBe(48);
});

test("on iOS the field takes its own width: the row's less Attach, the wand, Send and the gaps, so its words wrap at the capsule", () => {
  const { tree } = view({ text: "Ok", canSend: true });
  // Before the row has laid out: the window less the composer's 12 pt margins.
  const field = () => styleOf(nodes(tree, "TextInput")[0]!);
  expect(field().width).toBe(env.window.width - 24 - 3 * 44 - 2 * 8);
  expect(field().flex).toBeUndefined();
  // Android's field flexes in its row.
  const android = view({ text: "Ok", canSend: true }, {}, "android");
  expect(styleOf(nodes(android.tree, "TextInput")[0]!).flex).toBe(1);
});

test("on iOS the attach button, the field with the wand and Send are one glass group in one SwiftUI host", () => {
  const { tree } = view({ text: "Ok", canSend: true });
  // One host, one glass container, nothing drawn as a React Native glass view.
  expect(nodes(tree, "SwiftHost")).toHaveLength(1);
  const [container] = nodes(tree, "GlassEffectContainer");
  expect(container?.props.spacing).toBe(8);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  // The attach slot, the field's capsule and Send, side by side and bottom aligned.
  const [row] = nodes(container, "HStack");
  expect(row?.props).toMatchObject({ alignment: "bottom", spacing: 8 });
  const parts = row?.props.children as Node[];
  expect(parts).toHaveLength(3);
  expect(parts[0]?.props.testID).toBe("attach-menu");
  // The field is a glass capsule around the text input (React Native's, hosted) and the wand.
  const field = nodes(row, "HStack").find((node) =>
    modifiersOf(node).some((modifier) => modifier.$type === "glassEffect"),
  )!;
  expect(modifierOf(field, "glassEffect")).toMatchObject({
    glass: { variant: "regular" },
    shape: "roundedRectangle",
    cornerRadius: 22,
  });
  const [hosted] = nodes(field, "RNHostView");
  expect(hosted?.props.matchContents).toEqual({ vertical: true });
  expect(nodes(hosted, "TextInput")).toHaveLength(1);
  expect(labelled(field, "Refine with a prompt")).toHaveLength(1);
});

test("Send on iOS is the system's prominent glass button with the arrow, enabled once there is something to send, and the wand is the system's borderless button", () => {
  const empty = button(view().tree, "Send").props.native as Node;
  const style = (node: r<Node>, type: string) => modifierOf(node, type);
  expect(style(empty, "buttonStyle").style).toBe("glassProminent");
  expect(style(empty, "buttonBorderShape").shape).toBe("circle");
  expect(style(empty, "disabled").disabled).toBe(true);
  expect(style(empty, "tint").tint).toBe(env.theme.tokens.primary);
  expect(style(empty, "accessibilityIdentifier").identifier).toBe(
    "composer-send",
  );
  const [arrow] = nodes(empty, "SwiftImage");
  expect(arrow?.props.systemName).toBe("arrow.up");
  const ready = button(view({ text: "Ok", canSend: true }).tree, "Send").props
    .native as Node;
  expect(style(ready, "disabled").disabled).toBe(false);
  const wand = button(view().tree, "Refine with a prompt").props.native as Node;
  expect(style(wand, "buttonStyle").style).toBe("borderless");
  expect(nodes(wand, "SwiftImage")[0]?.props.systemName).toBe(
    "wand.and.sparkles",
  );
  expect(style(wand, "disabled").disabled).toBe(false);
  expect(
    modifierOf(
      button(view({}, { onRefine: null }).tree, "Refine with a prompt").props
        .native as Node,
      "disabled",
    ).disabled,
  ).toBe(true);
});

test("the controls that are React Native's have press feedback: iOS dims them, Android ripples", () => {
  const replying = view({
    replyTo: { messageId: "message-1" },
    state: { kind: "queued", reason: "offline" },
    attachment: { location: { latitudeE6: 1, longitudeE6: 2 } },
  });
  for (const label of ["Remove attachment", "Waiting for network · 1 queued"])
    expect(pressedStyle(button(replying.tree, label)), label).toMatchObject({
      opacity: 0.6,
    });
  const android = view(
    {
      text: "x",
      canSend: true,
      replyTo: { messageId: "message-1" },
    },
    {},
    "android",
  );
  for (const label of ["Refine with a prompt", "Send"])
    expect(
      button(android.tree, label).props.android_ripple,
      label,
    ).toBeDefined();
  // The ripple on Send is the one for a primary fill.
  expect(button(android.tree, "Send").props.android_ripple).toMatchObject({
    color: env.theme.tokens.pressedOnPrimary,
  });
});

test("the wand is disabled when there is nothing to refine for", () => {
  const { tree } = view({}, { onRefine: null });
  expect(button(tree, "Refine with a prompt").props.disabled).toBe(true);
});

test("a chat that cannot be sent to from here has a disabled composer", () => {
  const { tree } = view({ sends: false });
  const field = nodes(tree, "TextInput")[0]!;
  expect(field.props).toMatchObject({
    editable: false,
    placeholder: "Sending is not available here",
  });
  expect(button(tree, "Refine with a prompt").props.disabled).toBe(true);
  expect(button(tree, "Send").props.disabled).toBe(true);
});

test("the composer draws no reply bar of its own: the reply's strip above it is the one reply indicator (C137)", () => {
  const replying = view({ replyTo: { messageId: "message-1" } });
  expect(text(replying.tree)).not.toContain("Reply to");
  expect(labelled(replying.tree, "Cancel reply")).toHaveLength(0);
  expect(glyphs(replying.tree)).toEqual(["wand", "send"]);
  // The strip the conversation gives it floats above the row, in the composer's glass group.
  const strip = view(
    { replyTo: { messageId: "message-1" } },
    { strip: createElement("View", { testID: "reply-strip" }) },
  );
  const [group] = nodes(strip.tree, "GlassContainer");
  expect(nodes(group, "View").map((node) => node.props.testID)).toContain(
    "reply-strip",
  );
});

test("what is attached shows above the field with a button that takes it off", () => {
  const photo = view({
    canSend: true,
    attachment: {
      file: {
        kind: "image",
        uri: "file:///cache/lunch.jpg",
        name: "lunch.jpg",
      },
    },
  });
  expect(text(photo.tree)).toContain("Photo: lunch.jpg");
  expect(glyphs(photo.tree)[0]).toBe("photo");
  call(button(photo.tree, "Remove attachment"), "onPress");
  expect(photo.calls).toEqual(["remove-attachment"]);
  const place = view({
    attachment: { location: { latitudeE6: 1, longitudeE6: 2 } },
  });
  expect(text(place.tree)).toContain("Location");
  expect(glyphs(place.tree)[0]).toBe("location");
  const file = view({
    attachment: {
      file: { kind: "file", uri: "file:///cache/a.pdf", name: "a.pdf" },
    },
  });
  expect(glyphs(file.tree)[0]).toBe("document");
  expect(labelled(view().tree, "Remove attachment")).toHaveLength(0);
});

test("a send waiting for the network is told above the composer and tried now on a tap", () => {
  const waiting = view({ state: { kind: "queued", reason: "offline" } });
  expect(text(waiting.tree)).toContain("Waiting for network · 1 queued");
  const pill = button(waiting.tree, "Waiting for network · 1 queued");
  expect(pill.props.accessibilityHint).toBe("Tries to send now");
  call(pill, "onPress");
  expect(waiting.calls).toEqual(["retry"]);
  const label = nodes(waiting.tree, "Text").find((node) =>
    text(node).includes("Waiting for network"),
  )!;
  expect(styleOf(label).color).toBe(env.theme.tokens.offline);
  expect(glyphs(waiting.tree)[0]).toBe("clock");
});

test("a refused send, a reply problem and an attach problem are told in red; a send that went is not told here", () => {
  const refused = view({ state: { kind: "not_sent", refused: true } });
  expect(text(refused.tree)).toContain("cannot take it");
  const problems = view({
    replyProblem: "That message can no longer be replied to.",
    attachProblem: "That file is too large to send. The limit is 32 MB.",
  });
  expect(text(problems.tree)).toContain("no longer be replied to");
  expect(text(problems.tree)).toContain("too large to send");
  const colour = styleOf(
    nodes(problems.tree, "Text").find((node) =>
      text(node).includes("too large"),
    )!,
  ).color;
  expect(colour).toBe(env.theme.tokens.failure);
  for (const state of [
    { kind: "sending" },
    { kind: "sent" },
    { kind: "failed" },
  ])
    expect(glyphs(view({ state }).tree)).toEqual(["wand", "send"]);
});

test("the Android composer is the same bar on Material surfaces: the field is a tonal surface, Send a filled disc", () => {
  const { tree } = view({ text: "x", canSend: true }, {}, "android");
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(nodes(tree, "SwiftHost")).toHaveLength(0);
  // Send is a disc in the tint with the Material Send symbol in it, which ripples on the fill.
  const disc = nodes(tree, "View").find(
    (node) =>
      styleOf(node).backgroundColor === env.theme.tokens.primary &&
      styleOf(node).borderRadius === 24,
  );
  expect(styleOf(disc!)).toMatchObject({
    width: 48,
    height: 48,
    overflow: "hidden",
    // The neutral near-black of C135, not a brand colour.
    backgroundColor: "#171717",
  });
  expect(symbols(button(tree, "Send"), "send")[0]?.props).toMatchObject({
    size: 22,
    tintColor: env.theme.tokens.primaryForeground,
  });
  // Not ready, it is the disabled fill.
  const idle = view({}, {}, "android").tree;
  expect(
    nodes(idle, "View").some(
      (node) =>
        styleOf(node).backgroundColor === env.theme.tokens.disabled &&
        styleOf(node).borderRadius === 24,
    ),
  ).toBe(true);
  expect(symbols(button(idle, "Send"), "send")[0]?.props.tintColor).toBe(
    env.theme.tokens.subtle,
  );
});

const choicesOf = (...choices: readonly string[]) => choices;

function attach(
  choices: readonly string[],
  over: r<Record<string, unknown>> = {},
) {
  const picked: string[] = [];
  const tree = draw(AttachMenu, {
    choices,
    disabled: false,
    onChoose: (choice: string) => picked.push(choice),
    ...over,
  });
  return { picked, tree };
}

test("on iOS the Attach button is the system menu on a glass circle with the plus, offering a photo, a file and the location", () => {
  useThemeKind("ios");
  onIos();
  const { picked, tree } = attach(choicesOf("photo", "file", "location"));
  const [menu] = nodes(tree, "SwiftMenu");
  expect(menu?.props.label).toBeDefined();
  expect(
    nodes(render(menu?.props.label), "SwiftImage")[0]?.props.systemName,
  ).toBe("plus");
  const style = (type: string) =>
    modifiersOf(menu!).find((modifier) => modifier.$type === type);
  expect(style("buttonStyle")?.style).toBe("glass");
  expect(style("buttonBorderShape")?.shape).toBe("circle");
  expect(style("controlSize")?.size).toBe("regular");
  expect(style("accessibilityLabel")?.label).toBe("Attach");
  expect(style("disabled")?.disabled).toBe(false);
  const items = nodes(menu, "SwiftButton");
  expect(items.map((item) => item.props.label)).toEqual([
    "Photo",
    "File",
    "Location",
  ]);
  expect(items.map((item) => item.props.systemImage)).toEqual([
    "photo",
    "doc.text",
    "mappin",
  ]);
  for (const item of items) call(item, "onPress");
  expect(picked).toEqual(["photo", "file", "location"]);
});

test("the Attach menu offers only what the chat takes, and is disabled where the chat cannot send", () => {
  useThemeKind("ios");
  onIos();
  // Messenger and Instagram take no place; Instagram takes no document.
  expect(
    nodes(attach(choicesOf("photo", "file")).tree, "SwiftButton").map(
      (item) => item.props.label,
    ),
  ).toEqual(["Photo", "File"]);
  expect(
    nodes(attach(choicesOf("photo")).tree, "SwiftButton").map(
      (item) => item.props.label,
    ),
  ).toEqual(["Photo"]);
  expect(nodes(attach([]).tree, "SwiftButton")).toHaveLength(0);
  const closed = attach(choicesOf("photo"), { disabled: true });
  expect(
    modifiersOf(nodes(closed.tree, "SwiftMenu")[0]!).find(
      (modifier) => modifier.$type === "disabled",
    )?.disabled,
  ).toBe(true);
});

test("on Android Attach is a tonal icon button that drops Material's menu, which closes when a choice is made", async () => {
  useThemeKind("android");
  onAndroid();
  await warmNativeSymbols(
    ["add", "photo", "document", "location"],
    22,
    env.theme.tokens.foreground,
  );
  const first = mountedAttach();
  const [menu] = nodes(first.tree(), "ComposeDropdownMenu");
  expect(menu?.props.expanded).toBe(false);
  const button = pressable(first.tree(), "Attach");
  // The plus is Material's own symbol, drawn to an image.
  expect(nodes(button.props.native as never, "ComposeIcon")).toHaveLength(1);
  expect(nodes(first.tree(), "FilledTonalIconButton")).toHaveLength(1);
  // Pressing the button opens the menu, whose items offer what the chat takes, each with its symbol.
  call(button, "onPress");
  first.shown.update(first.props);
  const open = nodes(first.shown.tree, "ComposeDropdownMenu")[0]!;
  expect(open.props.expanded).toBe(true);
  const items = nodes(open, "ComposeMenuItem");
  expect(items.map((item) => text(item))).toEqual([
    "Photo",
    "File",
    "Location",
  ]);
  expect(nodes(open, "ComposeMenuItem.LeadingIcon")).toHaveLength(3);
  call(items[1]!, "onClick");
  expect(first.picked).toEqual(["file"]);
  first.shown.update(first.props);
  expect(
    nodes(first.shown.tree, "ComposeDropdownMenu")[0]?.props.expanded,
  ).toBe(false);
  // Tapping outside, or Back, closes it without choosing.
  call(button, "onPress");
  first.shown.update(first.props);
  call(nodes(first.shown.tree, "ComposeDropdownMenu")[0]!, "onDismissRequest");
  first.shown.update(first.props);
  expect(
    nodes(first.shown.tree, "ComposeDropdownMenu")[0]?.props.expanded,
  ).toBe(false);
  expect(first.picked).toEqual(["file"]);
  onIos();
});

function mountedAttach() {
  const picked: string[] = [];
  const props = {
    choices: ["photo", "file", "location"],
    disabled: false,
    onChoose: (choice: string) => picked.push(choice),
  };
  const shown = mount(AttachMenu, props);
  return { picked, props, shown, tree: () => shown.tree };
}
