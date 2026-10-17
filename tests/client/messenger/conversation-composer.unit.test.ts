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
import { onAndroid, onIos } from "./message-menu.support";
import {
  createElement,
  mount,
  modifierOf,
  modifiersOf,
  pressable,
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
    reply: null,
    attach: createElement("View", { testID: "attach-menu" }),
    onRefine: () => calls.push("refine"),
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

test("every control is a 44 pt target", () => {
  const { tree } = view({ text: "x", canSend: true });
  for (const label of ["Refine with a prompt", "Send"]) {
    const node = button(tree, label);
    expect(styleOf(node)).toMatchObject({ width: 44, height: 44 });
  }
  expect(styleOf(nodes(tree, "TextInput")[0]!).minHeight).toBe(44);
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

test("while the person replies, a bar above the field names whom and drops the reply", () => {
  const replying = view(
    { replyTo: { messageId: "message-1" } },
    { reply: { name: "Wei Jie", text: "Can someone pick up Ah Ma?" } },
  );
  expect(text(replying.tree)).toContain("Reply to Wei Jie");
  expect(text(replying.tree)).toContain("Can someone pick up Ah Ma?");
  expect(glyphs(replying.tree)).toEqual(["reply", "close", "wand", "send"]);
  call(button(replying.tree, "Cancel reply"), "onPress");
  expect(replying.calls).toEqual(["cancel-reply"]);
  const older = view({}, { reply: { name: null, text: null } });
  expect(text(older.tree)).toContain("Reply to an earlier message");
  expect(text(view().tree)).not.toContain("Reply to");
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
  expect(styleOf(label).color).toBe(env.theme.colors.warning);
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
  expect(colour).toBe(env.theme.colors.error);
  for (const state of [
    { kind: "sending" },
    { kind: "sent" },
    { kind: "failed" },
  ])
    expect(glyphs(view({ state }).tree)).toEqual(["wand", "send"]);
});

test("the Android composer is the same bar on flat tonal surfaces", () => {
  const { tree } = view({ text: "x", canSend: true }, {}, "android");
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(styleOf(button(tree, "Send")).backgroundColor).toBe("#006971");
});

test("Send on iOS is the Send symbol alone at 32 pt, in the tint when ready and tertiary when not, with no disc behind it", () => {
  const empty = button(view().tree, "Send");
  expect(styleOf(empty).backgroundColor).toBeUndefined();
  expect(symbols(empty, "send")[0]?.props).toMatchObject({
    size: 32,
    tintColor: env.theme.colors.labelTertiary,
  });
  const ready = button(view({ text: "Ok", canSend: true }).tree, "Send");
  expect(styleOf(ready).backgroundColor).toBeUndefined();
  expect(symbols(ready, "send")[0]?.props).toMatchObject({
    size: 32,
    tintColor: env.theme.colors.tint,
  });
  // The touch area stays 44 pt around the symbol.
  expect(styleOf(ready)).toMatchObject({ width: 44, height: 44 });
});

test("Send on Android is a filled disc with the Material Send symbol in it", () => {
  const empty = button(view({}, {}, "android").tree, "Send");
  expect(styleOf(empty).backgroundColor).toBe(env.theme.colors.disabledFill);
  expect(symbols(empty, "send")[0]?.props).toMatchObject({
    size: 22,
    tintColor: env.theme.colors.labelTertiary,
  });
  const ready = button(
    view({ text: "Ok", canSend: true }, {}, "android").tree,
    "Send",
  );
  expect(styleOf(ready)).toMatchObject({
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: env.theme.colors.tint,
  });
  expect(symbols(ready, "send")[0]?.props).toMatchObject({
    size: 22,
    tintColor: env.theme.colors.onTint,
  });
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
    env.theme.colors.label,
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
