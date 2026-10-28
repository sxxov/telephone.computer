import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  call,
  draw,
  env,
  glyphs,
  loadSource,
  nodes,
  text,
  useThemeKind,
} from "./conversation.support";
import { everyNode, load, pressable, styleOf, type Node } from "./ui.support";
import { warmRoles } from "./ui-glyph.support";

// The feature takes the kit's Composer from the kit's front door; the rest of the kit is not this test's, so
// the door gives the one component the feature uses.
const KitComposer = await load("domain/conversation/Composer.tsx", "Composer");
await mock.module(
  realpathSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/src/ui/index.ts",
        import.meta.url,
      ),
    ),
  ),
  () => ({ Composer: KitComposer }),
);

const Composer = await loadSource(
  "features/conversation/components/ChatComposer.tsx",
  "ChatComposer",
);
const { composerProps } =
  await import("../../../packages/client/messenger/src/features/composer/composer-props");

// The composer of a chat (ui.md 3.2): the feature gives the kit's Composer the
// draft, Send, what the chat takes and what the person is told; how it looks is
// the kit's (`ui-kit-composer.unit.test.ts`). These tests pin what the feature
// decides and what a tap does.

type Kind = "ios" | "android";
const KINDS: readonly Kind[] = ["ios", "android"];

function modelOf(
  calls: wr<string[]>,
  model: r<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    network: "whatsapp",
    text: "",
    replyTo: null,
    state: { kind: "none" },
    canSend: false,
    sends: true,
    known: true,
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
}

/** The composer on a platform, with the Android symbols the module's views take already drawn. */
async function view(
  model: r<Record<string, unknown>> = {},
  props: r<Record<string, unknown>> = {},
  kind: Kind = "ios",
) {
  const calls: string[] = [];
  useThemeKind(kind);
  env.system.os = kind;
  if (kind === "android") {
    await warmRoles(
      ["add", "send", "photo", "document", "location", "check"],
      env.theme.color.text.primary,
    );
    await warmRoles(
      ["close", "photo", "document", "location"],
      env.theme.color.text.primary,
    );
  }
  const tree = draw(Composer, {
    model: modelOf(calls, model),
    strip: null,
    ...props,
  });
  env.system.os = "ios";
  return { tree, calls };
}

/** The Attach control, whichever the platform draws: the system menu or Material's. */
function attachMenu(tree: unknown): Node | undefined {
  return [...nodes(tree, "SwiftMenu"), ...nodes(tree, "MenuButtonView")][0];
}

/** The words of the menu's items, and what choosing each does. */
function menuItems(tree: unknown): { label: string; choose: () => void }[] {
  const menu = attachMenu(tree);
  if (menu === undefined) return [];
  if (menu.type === "SwiftMenu")
    return nodes(menu, "SwiftButton").map((item) => ({
      label: String(item.props.label),
      choose: () => call(item, "onPress"),
    }));
  const items = menu.props.items as { key: string; label: string }[];
  return items.map((item) => ({
    label: item.label,
    choose: () =>
      call(menu, "onItemChosen", { nativeEvent: { key: item.key } }),
  }));
}

/** Whether a control with this accessibility label is drawn. */
function has(tree: unknown, label: string): boolean {
  return nodes(tree, "Pressable").some(
    (node) => node.props.accessibilityLabel === label,
  );
}

/** The names a screen reader gives the row's controls, in the order they are drawn. */
const labels = (tree: unknown): string[] => [
  ...(attachMenu(tree) === undefined ? [] : ["Attach"]),
  ...nodes(tree, "TextInput").map((node) =>
    String(node.props.accessibilityLabel),
  ),
  ...["Send"].filter((label) => has(tree, label)),
];

test("the composer is the Attach menu, the field and Send, on both platforms; the field holds its text only and there is no microphone (C145)", async () => {
  for (const kind of KINDS) {
    const { tree } = await view({}, {}, kind);
    expect(labels(tree)).toEqual(["Attach", "Message", "Send"]);
    expect(has(tree, "Refine with a prompt")).toBe(false);
    expect(JSON.stringify(labels(tree))).not.toMatch(/mic|voice|record/iu);
    expect(nodes(tree, "TextInput")[0]?.props).toMatchObject({
      placeholder: "Message",
      multiline: true,
      editable: true,
      value: "",
    });
  }
});

test("the iOS row's host keeps SwiftUI out of the keyboard's way: the dock rides on the keyboard by its own transform, and a second lift put the row 22 pt above its gap (AD4-11)", async () => {
  const { tree } = await view({}, {}, "ios");
  const [host] = nodes(tree, "SwiftHost");
  expect(host?.props.ignoreSafeArea).toBe("keyboard");
});

test("Send is disabled until there is something to send, and sends only on a tap", async () => {
  for (const kind of KINDS) {
    const empty = await view({}, {}, kind);
    expect(pressable(empty.tree, "Send").props.disabled).toBe(true);
    const ready = await view({ text: "Ok", canSend: true }, {}, kind);
    const send = pressable(ready.tree, "Send");
    expect(send.props.disabled).toBe(false);
    // Nothing is sent by typing.
    call(nodes(ready.tree, "TextInput")[0]!, "onChangeText", "Ok then");
    expect(ready.calls).toEqual(["text:Ok then"]);
    call(send, "onPress");
    expect(ready.calls.at(-1)).toBe("send");
  }
});

test("a chat that cannot be sent to from here has a disabled composer: one line of words at the field's height, not a text view that wraps (OWN-6)", async () => {
  for (const kind of KINDS) {
    const { tree } = await view({ sends: false, attachChoices: [] }, {}, kind);
    // The field takes no text: its words are one truncated line.
    expect(nodes(tree, "TextInput")).toHaveLength(0);
    const said = nodes(tree, "View").filter(
      (node) =>
        node.props.accessibilityLabel === "Sending is not available here",
    );
    expect(said).toHaveLength(1);
    expect(text(tree)).toContain("Sending is not available here");
    for (const label of ["Attach", "Send"])
      expect(pressable(tree, label).props.disabled).toBe(true);
  }
});

test("until the chat's capability is known the composer is drawn as it will be for a chat that takes messages: the enabled field, Attach in its place, Send idle; only a known no says sending is not available (OWN-6)", async () => {
  for (const kind of KINDS) {
    const waiting = await view(
      { known: false, sends: false, attachChoices: [] },
      {},
      kind,
    );
    expect(nodes(waiting.tree, "TextInput")[0]?.props).toMatchObject({
      editable: true,
      placeholder: "Message",
    });
    expect(text(waiting.tree)).not.toContain("not available");
    // Attach is in its place, in its enabled look, with nothing behind it; Send is idle.
    expect(attachMenu(waiting.tree)).toBeUndefined();
    expect(pressable(waiting.tree, "Send").props.disabled).toBe(true);
    const asked = await view({ sends: false, attachChoices: [] }, {}, kind);
    expect(text(asked.tree)).toContain("Sending is not available here");
  }
  expect(
    composerProps(modelOf([], { known: false, sends: false }) as never),
  ).toMatchObject({ placeholder: "Message", disabled: false, pending: true });
  expect(composerProps(modelOf([], { sends: false }) as never)).toMatchObject({
    placeholder: "Sending is not available here",
    disabled: true,
  });
});

test("the Attach menu offers a photo, a file and the place, and each runs its picker", async () => {
  for (const kind of KINDS) {
    const { tree, calls } = await view({}, {}, kind);
    const items = menuItems(tree);
    expect(items.map((item) => item.label)).toEqual([
      "Photo",
      "File",
      "Location",
    ]);
    for (const item of items) item.choose();
    expect(calls).toEqual(["attach:photo", "attach:file", "attach:location"]);
  }
});

test("the Attach menu offers only what the chat takes, and a chat that takes none has no Attach", async () => {
  for (const kind of KINDS) {
    // Messenger and Instagram take no place; Instagram takes no document.
    const files = await view({ attachChoices: ["photo", "file"] }, {}, kind);
    expect(menuItems(files.tree).map((item) => item.label)).toEqual([
      "Photo",
      "File",
    ]);
    const photos = await view({ attachChoices: ["photo"] }, {}, kind);
    expect(menuItems(photos.tree).map((item) => item.label)).toEqual(["Photo"]);
    const none = await view({ attachChoices: [] }, {}, kind);
    expect(labels(none.tree)).toEqual(["Message", "Send"]);
  }
});

test("the composer draws no reply bar of its own: the reply's strip above it is the one reply indicator (C137)", async () => {
  for (const kind of KINDS) {
    const replying = await view(
      { replyTo: { messageId: "message-1" } },
      {},
      kind,
    );
    expect(text(replying.tree)).not.toContain("Reply to");
    expect(has(replying.tree, "Cancel reply")).toBe(false);
    // The strip the conversation gives it floats above the row.
    const strip = { type: "View", props: { testID: "reply-strip" } };
    const withStrip = await view(
      { replyTo: { messageId: "message-1" } },
      { strip },
      kind,
    );
    // It stands in a slot above the row and out of the dock's flow: absolute, its bottom edge at the composer's top (UL-71 S2).
    const slot = nodes(withStrip.tree, "View").find(
      (v) =>
        styleOf(v).position === "absolute" &&
        styleOf(v).bottom === "100%" &&
        nodes(v, "View").some((inner) => inner.props.testID === "reply-strip"),
    );
    expect(slot).toBeDefined();
    expect(nodes(slot!, "TextInput")).toHaveLength(0);
  }
});

test("while the reply sheet's Ask field is in use the row gives way to it, and stays mounted", async () => {
  const hidden = (tree: unknown) =>
    nodes(tree, "View").some(
      (v) =>
        nodes(v, "TextInput").length === 1 && styleOf(v).display === "none",
    );
  for (const kind of KINDS) {
    const shown = await view({}, {}, kind);
    const asking = await view({}, { hideRow: true }, kind);
    expect(hidden(shown.tree)).toBe(false);
    expect(hidden(asking.tree)).toBe(true);
    expect(nodes(asking.tree, "TextInput")).toHaveLength(1);
  }
});

test("what is attached shows above the field with a chip that takes it off", async () => {
  const files = [
    ["image", "lunch.jpg", "Photo: lunch.jpg", "photo"],
    ["file", "a.pdf", "File: a.pdf", "document"],
  ] as const;
  for (const kind of KINDS)
    for (const [fileKind, name, label, glyph] of files) {
      const { tree, calls } = await view(
        {
          canSend: true,
          attachment: {
            file: { kind: fileKind, uri: `file:///cache/${name}`, name },
          },
        },
        {},
        kind,
      );
      expect(text(tree).replaceAll("\u00a0", " ")).toContain(label);
      if (kind === "ios") expect(glyphs(tree)[0]).toBe(glyph);
      call(pressable(tree, `Remove attachment: ${label}`), "onPress");
      expect(calls).toEqual(["remove-attachment"]);
    }
  const place = await view({
    attachment: { location: { latitudeE6: 1, longitudeE6: 2 } },
  });
  expect(text(place.tree).replaceAll("\u00a0", " ")).toContain("Location");
  expect(glyphs(place.tree)[0]).toBe("location");
  const bare = await view();
  expect(
    nodes(bare.tree, "Pressable").some((node) =>
      String(node.props.accessibilityLabel).startsWith("Remove attachment"),
    ),
  ).toBe(false);
});

test("a send waiting for the network is told above the composer and tried now with a button", async () => {
  for (const kind of KINDS) {
    const waiting = await view(
      { state: { kind: "queued", reason: "offline" } },
      {},
      kind,
    );
    // A notice's last two words are tied with a no-break space (AD0-52): read as a person reads them.
    expect(text(waiting.tree).replaceAll("\u00a0", " ")).toContain(
      "Waiting for network · 1 queued",
    );
    call(pressable(waiting.tree, "Try sending now"), "onPress");
    expect(waiting.calls).toEqual(["retry"]);
    if (kind === "ios") expect(glyphs(waiting.tree)[0]).toBe("clock");
  }
});

test("a refused send, a reply problem and an attach problem are told as problems; a send that went is not told here", async () => {
  for (const kind of KINDS) {
    const refused = await view(
      { state: { kind: "not_sent", refused: true } },
      {},
      kind,
    );
    expect(text(refused.tree).replaceAll("\u00a0", " ")).toContain(
      "cannot take it",
    );
    const problems = await view(
      {
        replyProblem: "That message can no longer be replied to.",
        attachProblem: "That file is too large to send. The limit is 32 MB.",
      },
      {},
      kind,
    );
    expect(text(problems.tree).replaceAll("\u00a0", " ")).toContain(
      "no longer be replied to",
    );
    expect(text(problems.tree).replaceAll("\u00a0", " ")).toContain(
      "too large to send",
    );
    // No button: only a waiting send can be tried now.
    expect(has(problems.tree, "Try sending now")).toBe(false);
    for (const state of [
      { kind: "sending" },
      { kind: "sent" },
      { kind: "failed" },
    ]) {
      const told = await view({ state }, {}, kind);
      expect(has(told.tree, "Try sending now")).toBe(false);
      expect(text(told.tree)).not.toContain("Waiting");
    }
  }
});

test("the kit is given the model's words: the placeholder, the labels, the menu's items, and a tone for each notice", () => {
  const calls: string[] = [];
  const props = composerProps(
    modelOf(calls, {
      state: { kind: "queued", reason: "offline" },
      attachProblem: "That file has no name.",
      attachChoices: ["photo", "location"],
      attachment: {
        file: {
          kind: "image",
          uri: "file:///cache/lunch.jpg",
          name: "lunch.jpg",
        },
      },
      canSend: true,
    }) as never,
  );
  expect(props).toMatchObject({
    placeholder: "Message",
    disabled: false,
    canSend: true,
    sendLabel: "Send",
    attach: { label: "Attach" },
    attachment: {
      label: "Photo: lunch.jpg",
      icon: "photo",
      accessibilityLabel: "Remove attachment: Photo: lunch.jpg",
    },
  });
  expect(props.attach?.items).toEqual([
    { key: "photo", label: "Photo", icon: "photo" },
    { key: "location", label: "Location", icon: "location" },
  ]);
  expect(
    props.notices?.map((notice) => [notice.key, notice.tone, notice.icon]),
  ).toEqual([
    ["queued", "warning", "clock"],
    ["attach", "destructive", "warning"],
  ]);
  // Only the waiting send has an action, which delivers it now; a menu key that is none picks nothing.
  expect(props.notices?.map((notice) => notice.action?.label)).toEqual([
    "Try now",
    undefined,
  ]);
  props.notices?.[0]?.action?.onPress();
  props.attach?.onSelect("video");
  props.attach?.onSelect("location");
  expect(calls).toEqual(["retry", "attach:location"]);
});
