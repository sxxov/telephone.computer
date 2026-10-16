import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import { message } from "./read-model.support";

// React Native and FlashList do not load outside the app; the components are
// rendered to host elements by calling them, which their render-only design
// (AP-21) allows.
const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
const timelineFile = source("features/conversation/components/Timeline.tsx");
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, timelineFile));
await mock.module(resolved("react-native"), () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
await mock.module(resolved("@shopify/flash-list"), () => ({
  FlashList: "FlashList",
}));
// Loaded by path: the root typecheck does not compile the app's TSX.
type Component = (props: r<Record<string, unknown>>) => unknown;
const { Timeline } = (await import(timelineFile)) as { Timeline: Component };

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

function nodes(value: unknown, type: string): Node[] {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => nodes(item, type));
  if (!isNode(value)) return [];
  return [
    ...(value.type === type ? [value] : []),
    ...nodes(value.props.children, type),
  ];
}

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

function press(value: unknown, label: string): void {
  const button = nodes(value, "Pressable").find((node: r<Node>) =>
    text(node).includes(label),
  );
  if (button === undefined) throw new Error(`No button ${label}`);
  (button.props.onPress as () => void)();
}

function list(element: unknown): Node {
  if (!isNode(element) || element.type !== "FlashList")
    throw new Error("Expected a FlashList");
  return element;
}

function timeline(
  events: readonly TimelineEvent[],
  overrides: r<Record<string, unknown>> = {},
) {
  let loads = 0;
  const element = list(
    Timeline({
      events,
      replies: indexReplies(events),
      senders: new Map(),
      ownId: "account",
      now: Date.parse("2026-10-13T12:00:00Z"),
      loading: false,
      failed: false,
      hasOlder: true,
      loadingOlder: false,
      onLoadOlder: () => {
        loads += 1;
      },
      onRetry: () => undefined,
      onVisible: () => undefined,
      footer: null,
      anchor: bottomAnchor(),
      ...overrides,
    }),
  );
  return { element, loads: () => loads };
}

test("the timeline opens at the newest message and reads older pages from the top", () => {
  const events = [
    message(1),
    message(2, { senderId: "account" }),
    message(3, { replyTo: { messageId: "message-1", partId: null } }),
    message(4, { replyTo: { messageId: "older", partId: null } }),
  ];
  const { element, loads } = timeline(events);
  expect(element.props.data).toBe(events);
  expect(element.props.maintainVisibleContentPosition).toMatchObject({
    startRenderingFromBottom: true,
  });
  (element.props.onStartReached as () => void)();
  press(render(element.props.ListHeaderComponent), "Earlier messages");
  expect(loads()).toBe(2);

  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const row = (index: number) =>
    text(render(renderItem({ item: events[index], index })));
  expect(row(0)).toContain("peer");
  expect(row(1)).not.toContain("peer");
  expect(row(2)).toContain("Reply to: text 1");
  expect(row(3)).toContain("Reply to an earlier message");
});

test("the timeline names each sender the way WhatsApp does", () => {
  const events = [
    message(1, { senderId: "lid-201000000001" }),
    message(2, { senderId: "60123456789" }),
    message(3, { senderId: "lid-201000000009" }),
    message(4, { senderId: "account" }),
    message(5, { senderId: "lid-201000000002" }),
    message(6, { senderId: "lid-201000000003" }),
  ];
  const person = (userId: string, fields: r<Record<string, string>>) => ({
    userId,
    name: null,
    businessName: null,
    pushName: null,
    phone: null,
    avatar: null,
    ...fields,
  });
  const senders = new Map([
    [
      "lid-201000000001",
      person("lid-201000000001", { name: "Aisha Rahman", pushName: "Aisha" }),
    ],
    ["60123456789", person("60123456789", { phone: "+60 12-345 6789" })],
    [
      "lid-201000000002",
      person("lid-201000000002", { pushName: "Ben", phone: "+1 555-010-0006" }),
    ],
    ["lid-201000000003", person("lid-201000000003", { pushName: "Mei" })],
  ]);
  const { element } = timeline(events, { senders });
  // Names arrive after the rows; a new map draws them again.
  expect(element.props.extraData).toBe(senders);
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const rendered = (index: number) =>
    render(renderItem({ item: events[index], index }));
  const row = (index: number) => text(rendered(index));
  expect(row(0)).toContain("Aisha Rahman");
  expect(row(0)).not.toContain("~Aisha");
  expect(row(0)).not.toContain("lid-201000000001");
  expect(row(1)).toContain("+60 12-345 6789");
  expect(row(2)).toContain("lid-…0009");
  expect(row(2)).not.toContain("lid-201000000009");
  // The user's own messages carry no sender line.
  expect(row(3)).not.toContain("account");
  expect(row(4)).toContain("+1 555-010-0006 ~Ben");
  const note = nodes(rendered(4), "Text").find(
    (node: r<Node>) => text(node) === " ~Ben",
  );
  expect(note?.props.style).toEqual({ color: "#5b6b75", fontWeight: "400" });
  expect(row(5)).toContain("~Mei");
});

test("a message shows its attachment above its caption, and an attachment alone without its name", () => {
  const events = [
    message(1, {
      text: "The lunch place",
      media: "mxc://m1",
      mediaKind: "image",
    }),
    message(2, { text: "", media: "mxc://m2", mediaKind: "voice" }),
  ];
  const { element } = timeline(events, {
    media: (event: r<TimelineEvent>) => `media of ${event.sequence}`,
  });
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const row = (index: number) =>
    text(render(renderItem({ item: events[index], index })));
  expect(row(0)).toContain("media of 1The lunch place");
  // The attachment's view names it; no "Voice message" text repeats it.
  expect(row(1)).toContain("media of 2");
  expect(row(1)).not.toContain("Voice message");
  // Without an attachment view, the text names it.
  const { element: plain } = timeline(events);
  const plainItem = plain.props.renderItem as (info: unknown) => unknown;
  expect(text(render(plainItem({ item: events[1], index: 1 })))).toContain(
    "Voice message",
  );
});

test("the timeline reports the newest and oldest rows on screen", () => {
  const events = [message(1), message(2), message(3)];
  const reported: string[][] = [];
  const { element } = timeline(events, {
    onVisible: (newest: string, oldest: string) =>
      reported.push([newest, oldest]),
  });
  const changed = element.props.onViewableItemsChanged as (
    info: unknown,
  ) => void;
  changed({ viewableItems: [{ item: events[1] }, { item: events[2] }] });
  changed({ viewableItems: [] });
  expect(reported).toEqual([["3", "2"]]);
});

test("the timeline stops reading at the start of the chat and offers a retry on failure", () => {
  const start = timeline([message(1)], { hasOlder: false });
  expect(start.element.props.onStartReached).toBeUndefined();
  expect(text(render(start.element.props.ListHeaderComponent))).toBe(
    "Start of this chat on this phone.",
  );
  const loading = timeline([message(1)], { loadingOlder: true });
  expect(loading.element.props.onStartReached).toBeUndefined();

  let retries = 0;
  const failed = timeline([], {
    failed: true,
    onRetry: () => {
      retries += 1;
    },
  });
  press(render(failed.element.props.ListHeaderComponent), "Try again");
  expect(retries).toBe(1);
});

test("dragging the timeline or tapping beside its buttons puts the keyboard away", () => {
  const { element } = timeline([message(1), message(2)]);
  // A drag dismisses the keyboard on both platforms; a tap no button takes
  // dismisses it, and a button tapped while typing acts on the first tap.
  expect(element.props).toMatchObject({
    keyboardDismissMode: "on-drag",
    keyboardShouldPersistTaps: "handled",
  });
});

test("the timeline hands its list and scroll events to its anchor", () => {
  const anchor = bottomAnchor();
  const { element } = timeline([message(1), message(2)], { anchor });
  // The anchor keeps the newest rows above the composer as the keyboard
  // opens (timeline-anchor.unit.test.ts).
  expect(element.props).toMatchObject({
    ref: anchor.attach,
    onScroll: anchor.onScroll,
    onLayout: anchor.onLayout,
    onContentSizeChange: anchor.onContentSizeChange,
  });
});
