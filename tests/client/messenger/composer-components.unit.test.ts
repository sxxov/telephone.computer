import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import { message } from "./read-model.support";

// React Native does not load outside the app; the render-only components
// (AP-21) are rendered to host elements by calling them.
const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
const actionsFile = source(
  "features/conversation/components/MessageActions.tsx",
);
const FONT_SCALE = 1.5;
await mock.module(
  realpathSync(Bun.resolveSync("react-native", actionsFile)),
  () => ({
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    TextInput: "TextInput",
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    useWindowDimensions: () => ({ fontScale: FONT_SCALE }),
  }),
);
// Loaded by path: the root typecheck does not compile the app's TSX.
type Component = (props: r<Record<string, unknown>>) => unknown;
const { MessageActions } = (await import(actionsFile)) as {
  MessageActions: Component;
};
const { Composer } = (await import(
  source("features/composer/components/Composer.tsx")
)) as { Composer: Component };
const { SuggestionOptions } = (await import(
  source("features/suggestions/components/SuggestionOptions.tsx")
)) as { SuggestionOptions: Component };

/** A replyable target's slot before its options arrive. */
function emptySlot() {
  return SuggestionOptions({
    view: { kind: "loading" },
    onPick: () => undefined,
    onRetry: () => undefined,
    onRefine: null,
  });
}

type Node = { type: unknown; props: Record<string, unknown> };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "props" in value;
}

/** Calls function components down to host elements. */
function render(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(render);
  if (!isNode(value)) return value;
  if (typeof value.type === "function")
    return render((value.type as (props: unknown) => unknown)(value.props));
  return {
    type: value.type,
    props: { ...value.props, children: render(value.props.children) },
  };
}

/** Host elements in document order. */
function walk(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(walk);
  if (!isNode(value)) return [];
  return [value, ...walk(value.props.children)];
}

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

function labelled(tree: unknown, label: string): Node {
  const found = walk(tree).find(
    (node: r<Node>) => node.props.accessibilityLabel === label,
  );
  if (found === undefined) throw new Error(`No element labelled ${label}`);
  return found;
}

function composerModel(overrides: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  return {
    calls,
    model: {
      network: "whatsapp",
      text: "hello",
      replyTo: null,
      state: { kind: "none" },
      canSend: true,
      sends: true,
      replyProblem: null,
      attachment: null,
      attachProblem: null,
      setText: (value: string) => calls.push(`text:${value}`),
      attach: (choice: string) => calls.push(`attach:${choice}`),
      removeAttachment: () => calls.push("remove-attachment"),
      send: () => calls.push("send"),
      retry: () => calls.push("retry"),
      selectReply: (event: r<TimelineEvent>) =>
        calls.push(`reply:${event.messageId}`),
      cancelReply: () => calls.push("cancel"),
      ...overrides,
    },
  };
}

const target = message(1);
const events = [
  target,
  message(2, { replyTo: { messageId: "message-1", partId: null } }),
  message(3),
  message(4, { replyTo: { messageId: "message-1", partId: null } }),
];

function actions(replyable: boolean) {
  const composer = composerModel();
  const tree = render(
    MessageActions({
      event: target,
      composer: composer.model,
      replies: indexReplies(events),
      suggestions: replyable ? emptySlot() : null,
    }),
  );
  return { tree, calls: composer.calls };
}

test("a replyable message shows its actual replies before the suggestion slot", () => {
  const { tree, calls } = actions(true);
  const order = walk(tree)
    .map((node: r<Node>) => node.props.accessibilityLabel)
    .filter((label: unknown) => typeof label === "string");
  expect(order).toEqual(["Replies", "Reply suggestions"]);
  // Only the explicit reply links count as replies (C47), oldest first.
  expect(text(labelled(tree, "Replies"))).toBe("Repliestext 2text 4");
  const reply = walk(tree).find(
    (node: r<Node>) => node.type === "Pressable" && text(node) === "Reply",
  );
  (reply?.props.onPress as () => void)();
  expect(calls).toEqual(["reply:message-1"]);
});

test("the suggestion slot keeps room for every single-line option at any font size", () => {
  const slot = labelled(actions(true).tree, "Reply suggestions");
  const rows = walk(slot.props.children).filter(
    (node: r<Node>) => node.type === "Text" && node.props.numberOfLines === 1,
  );
  expect(rows).toHaveLength(SUGGESTION_OPTIONS);
  // The option rows and one row of actions.
  const [, sized] = slot.props.style as [unknown, { minHeight: number }];
  expect(sized.minHeight).toBe((SUGGESTION_OPTIONS + 1) * 40 * FONT_SCALE);
});

test("a message outside the replyable listing gets no slot, and a reply-less target keeps its slot", () => {
  expect(
    walk(actions(false).tree).some(
      (node: r<Node>) => node.props.accessibilityLabel === "Reply suggestions",
    ),
  ).toBe(false);
  const composer = composerModel();
  const lone = render(
    MessageActions({
      event: message(3),
      composer: composer.model,
      replies: indexReplies(events),
      suggestions: emptySlot(),
    }),
  );
  const labels = walk(lone)
    .map((node: r<Node>) => node.props.accessibilityLabel)
    .filter((label: unknown) => typeof label === "string");
  expect(labels).toEqual(["Reply suggestions"]);
});

function composer(overrides: r<Record<string, unknown>> = {}) {
  const built = composerModel(overrides);
  const tree = render(Composer({ model: built.model, replyLabel: "text 1" }));
  const press = (label: string) => {
    const button = walk(tree).find(
      (node: r<Node>) => node.type === "Pressable" && text(node) === label,
    );
    if (button === undefined) throw new Error(`No button ${label}`);
    if (button.props.disabled !== true) (button.props.onPress as () => void)();
  };
  return { tree, press, calls: built.calls };
}

test("the composer sends only on an explicit press and shows the send state", () => {
  const ready = composer();
  ready.press("Send");
  expect(ready.calls).toEqual(["send"]);

  const blocked = composer({ canSend: false, state: { kind: "sending" } });
  blocked.press("Send");
  expect(blocked.calls).toEqual([]);
  expect(text(blocked.tree)).toContain("Sending…");

  const queued = composer({
    canSend: false,
    state: { kind: "queued", reason: "offline" },
  });
  expect(text(queued.tree)).toContain("Waiting for WhatsApp to connect.");
  queued.press("Try now");
  expect(queued.calls).toEqual(["retry"]);
});

test("the composer shows the reply being written and lets it go", () => {
  const replying = composer({
    replyTo: {
      chat: { network: "whatsapp", accountId: "a", conversationId: "c" },
      messageId: "message-1",
    },
  });
  expect(text(replying.tree)).toContain("Replying to text 1");
  replying.press("Cancel reply");
  expect(replying.calls).toEqual(["cancel"]);
  const field = walk(replying.tree).find(
    (node: r<Node>) => node.type === "TextInput",
  );
  (field?.props.onChangeText as (value: string) => void)("typed");
  expect(replying.calls).toEqual(["cancel", "text:typed"]);
});

test("the composer offers a photo, a file and a place, and shows what is attached", () => {
  const empty = composer();
  empty.press("Photo");
  empty.press("File");
  empty.press("Location");
  expect(empty.calls).toEqual([
    "attach:photo",
    "attach:file",
    "attach:location",
  ]);
  expect(text(empty.tree)).not.toContain("Remove");

  const attached = composer({
    canSend: true,
    attachment: {
      file: {
        kind: "image",
        uri: "file:///cache/lunch.jpg",
        name: "lunch.jpg",
      },
    },
  });
  expect(text(attached.tree)).toContain("Photo: lunch.jpg");
  // One attachment at a time: the choices give way to its removal.
  expect(
    walk(attached.tree).some(
      (node: r<Node>) => node.type === "Pressable" && text(node) === "Photo",
    ),
  ).toBe(false);
  attached.press("Remove");
  expect(attached.calls).toEqual(["remove-attachment"]);

  const problem = composer({
    attachProblem: "That file is too large to send. The limit is 32 MB.",
  });
  expect(text(problem.tree)).toContain("too large to send");

  const unsupported = composer({ sends: false, canSend: false });
  expect(
    walk(unsupported.tree).some(
      (node: r<Node>) => node.type === "Pressable" && text(node) === "Photo",
    ),
  ).toBe(false);
});
