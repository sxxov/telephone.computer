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
import { modifierOf } from "./ui.support";

const ComposerView = await loadSource(
  "features/composer/components/ComposerView.tsx",
  "ComposerView",
);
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
    onAttach: () => calls.push("attach-menu"),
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

test("the composer is an attach button, the field with the wand inside it, and Send; there is no microphone", () => {
  const { tree } = view();
  const labels = nodes(tree, "Pressable")
    .map((node) => node.props.accessibilityLabel)
    .concat(
      nodes(tree, "TextInput").map((node) => node.props.accessibilityLabel),
    );
  expect(labels).toEqual(["Attach", "Refine with a prompt", "Send", "Message"]);
  expect(glyphs(tree)).toEqual(["add", "wand", "send"]);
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

test("the attach button opens the attach menu", () => {
  const { tree, calls } = view();
  const attach = button(tree, "Attach");
  call(attach, "onPress");
  expect(calls).toEqual(["attach-menu"]);
  expect(attach.props.accessibilityRole).toBe("button");
});

test("every control is a 44 pt target", () => {
  const { tree } = view({ text: "x", canSend: true });
  for (const label of ["Refine with a prompt", "Send"]) {
    const node = button(tree, label);
    expect(styleOf(node)).toMatchObject({ width: 44, height: 44 });
  }
  // Attach is the system glass circle, which is a 44 pt control by itself.
  const attach = button(tree, "Attach").props.native as Node;
  expect(modifierOf(attach, "controlSize").size).toBe("regular");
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
  expect(button(tree, "Attach").props.disabled).toBe(true);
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
  expect(glyphs(replying.tree)).toEqual([
    "reply",
    "close",
    "add",
    "wand",
    "send",
  ]);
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
    expect(glyphs(view({ state }).tree)).toEqual(["add", "wand", "send"]);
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

test("the attach menu offers a photo, a file and the person's location", () => {
  const picked: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(AttachMenu, {
    choices: ["photo", "file", "location"],
    onChoose: (choice: string) => picked.push(choice),
  });
  for (const label of ["Attach photo", "Attach file", "Attach location"])
    call(button(tree, label), "onPress");
  expect(picked).toEqual(["photo", "file", "location"]);
  expect(glyphs(tree)).toEqual(["photo", "document", "location"]);
  expect(text(tree)).toBe("PhotoFileLocation");
  for (const row of nodes(tree, "Pressable"))
    expect(Number(styleOf(row).minHeight)).toBeGreaterThanOrEqual(44);
});

test("the attach menu offers only what the chat takes", () => {
  useThemeKind("ios-glass");
  // Messenger and Instagram take no place; Instagram takes no document.
  const messenger = draw(AttachMenu, {
    choices: ["photo", "file"],
    onChoose: () => undefined,
  });
  expect(text(messenger)).toBe("PhotoFile");
  expect(labelled(messenger, "Attach location")).toHaveLength(0);
  const instagram = draw(AttachMenu, {
    choices: ["photo"],
    onChoose: () => undefined,
  });
  expect(text(instagram)).toBe("Photo");
  expect(glyphs(instagram)).toEqual(["photo"]);
  expect(
    nodes(
      draw(AttachMenu, { choices: [], onChoose: () => undefined }),
      "Pressable",
    ),
  ).toHaveLength(0);
});
