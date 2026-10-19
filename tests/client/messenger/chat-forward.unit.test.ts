import { afterEach, expect, test } from "bun:test";
import type { ReadMediaResponse } from "@common/contracts/native/media";
import {
  forwardable,
  planForward,
  sendForward,
  type ForwardBridge,
} from "../../../packages/client/messenger/src/features/conversation/forward";
import { menuActions } from "../../../packages/client/messenger/src/features/conversation/message-menu";
import { messageQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { chatsMatching } from "../../../packages/client/messenger/src/features/conversation/forward-search";
import {
  call,
  draw,
  loadSource,
  styleOf,
  useThemeKind,
} from "./conversation.support";
import "./message-menu.support";
import { createElement, env, pressable } from "./ui.support";
import { nodes } from "./conversation.support";
import {
  FakeDevice,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";
import { queryHarness } from "./query.support";

// Forwarding one message to one chat (M14): what is offered, what a message
// sends, and how it goes out.

const MessageMenuView = await loadSource(
  "features/conversation/components/MessageMenuView.tsx",
  "MessageMenuView",
);
const ChatChoice = await loadSource(
  "features/conversation/components/ChatChoice.tsx",
  "ChatChoice",
);
const ForwardSearchBar = await loadSource(
  "features/conversation/components/ForwardSearchBar.tsx",
  "ForwardSearchBar",
);
const ListLookProvider = await loadSource(
  "ui/theme/surface.tsx",
  "ListLookProvider",
);
const { SHAPE_PATHS } =
  await import("../../../packages/client/messenger/src/ui/components/shapeArt");
const harness = queryHarness();
afterEach(() => harness.reset());

const ready = (
  extra: r<Partial<ReadMediaResponse>> = {},
): ReadMediaResponse => ({
  state: "ready",
  uri: "file:///cache/a.jpg",
  mime: "image/jpeg",
  code: null,
  ...extra,
});

test("a message with words or an attachment can be forwarded, and a removed or empty one cannot", () => {
  expect(forwardable(message(1))).toBe(true);
  expect(
    forwardable(message(1, { text: "", media: "handle", mediaKind: "image" })),
  ).toBe(true);
  expect(forwardable(message(1, { text: "  " }))).toBe(false);
  expect(forwardable(message(1, { removed: true, text: "" }))).toBe(false);
});

test("words go as a text, a file goes with its words as the caption, and each waits for what it needs", () => {
  expect(planForward(message(1), undefined)).toEqual({
    kind: "ready",
    send: { kind: "text", text: "text 1" },
  });
  const photo = message(2, {
    text: "lunch",
    media: "h",
    mediaKind: "image",
    mediaName: "lunch.jpg",
  });
  expect(planForward(photo, ready())).toEqual({
    kind: "ready",
    send: {
      kind: "file",
      caption: "lunch",
      file: {
        kind: "image",
        uri: "file:///cache/a.jpg",
        name: "lunch.jpg",
        mime: "image/jpeg",
      },
    },
  });
  // The phone has not got the file yet: nothing is sent until it has.
  expect(planForward(photo, undefined)).toEqual({ kind: "preparing" });
  expect(
    planForward(photo, { state: "loading", uri: null, mime: null, code: null }),
  ).toEqual({ kind: "preparing" });
  expect(
    planForward(photo, {
      state: "unavailable",
      uri: null,
      mime: null,
      code: "too_large",
    }),
  ).toMatchObject({
    kind: "unavailable",
    text: "This file is too large to forward from here.",
  });
  expect(
    planForward(photo, {
      state: "unavailable",
      uri: null,
      mime: null,
      code: "failed",
    }),
  ).toMatchObject({
    kind: "unavailable",
    text: "This file isn't available to forward right now.",
  });
  expect(planForward(null, undefined)).toMatchObject({ kind: "unavailable" });
  expect(planForward(message(1, { removed: true }), undefined)).toMatchObject({
    text: "This message was removed.",
  });
  expect(planForward(message(1, { text: "" }), undefined)).toEqual({
    kind: "empty",
  });
});

test("a sticker goes as a picture, a voice note as audio, and a file the source did not name gets a name from its kind and type", () => {
  const plan = (mediaKind: string, response: r<ReadMediaResponse>) =>
    planForward(
      message(1, { text: "", media: "h", mediaKind: mediaKind as "image" }),
      response,
    );
  const file = (value: r<ReturnType<typeof planForward>>) =>
    value.kind === "ready" && value.send.kind === "file" ? value.send : null;
  expect(
    file(plan("sticker", ready({ mime: "image/webp" })))?.file,
  ).toMatchObject({ kind: "image", name: "Sticker.webp" });
  expect(file(plan("voice", ready({ mime: "audio/ogg" })))?.file).toMatchObject(
    { kind: "audio", name: "Voice message.ogg" },
  );
  expect(file(plan("video", ready({ mime: null })))?.file).toEqual({
    kind: "video",
    uri: "file:///cache/a.jpg",
    name: "Video",
  });
  expect(
    file(plan("file", ready({ mime: "application/pdf" })))?.file.kind,
  ).toBe("file");
  // No words, no caption.
  expect(file(plan("image", ready()))?.caption).toBe("");
});

const target = {
  network: "whatsapp",
  connectionId: "c".repeat(48),
  generation: "g".repeat(48),
  accountId: "account",
  conversationId: "peer@s.whatsapp.net",
} as const;

function bridge(outcome: "saved" | "unavailable" | "refused") {
  const sent: { method: string; request: Record<string, unknown> }[] = [];
  const answer = { outcome, record: null };
  const fake: ForwardBridge = {
    sendMessage: (request) => {
      sent.push({ method: "sendMessage", request: { ...request } });
      return Promise.resolve(answer);
    },
    sendAttachment: (request) => {
      sent.push({ method: "sendAttachment", request: { ...request } });
      return Promise.resolve(answer);
    },
  };
  return { fake, sent };
}

test("a forward is one send under a new command id to the chat the person picked", async () => {
  const text = bridge("saved");
  expect(
    await sendForward(
      text.fake,
      target,
      { kind: "text", text: "see you at 7" },
      "cmd-1",
    ),
  ).toBe("sent");
  expect(text.sent).toEqual([
    {
      method: "sendMessage",
      request: { ...target, commandId: "cmd-1", text: "see you at 7" },
    },
  ]);
  const file = bridge("saved");
  const send = {
    kind: "file",
    caption: "",
    file: { kind: "image", uri: "file:///a.jpg", name: "a.jpg" },
  } as const;
  await sendForward(file.fake, target, send, "cmd-2");
  // An empty caption is left out, as the composer leaves it.
  expect(file.sent).toEqual([
    {
      method: "sendAttachment",
      request: { ...target, commandId: "cmd-2", file: send.file },
    },
  ]);
  await sendForward(file.fake, target, { ...send, caption: "lunch" }, "cmd-3");
  expect(file.sent[1]?.request.caption).toBe("lunch");
  expect(
    await sendForward(
      bridge("unavailable").fake,
      target,
      { kind: "text", text: "x" },
      "cmd-4",
    ),
  ).toBe("unavailable");
  expect(
    await sendForward(
      bridge("refused").fake,
      target,
      { kind: "text", text: "x" },
      "cmd-5",
    ),
  ).toBe("refused");
});

const can = { canReply: true, canRemember: true };

test("Forward is listed after Reply, and the menu's item opens the picker", () => {
  expect(menuActions(message(1), { ...can, canForward: true })).toEqual([
    "reply",
    "forward",
    "copy",
    "select",
    "remember",
  ]);
  expect(menuActions(message(1), can)).not.toContain("forward");
  expect(
    menuActions(message(1, { text: "", media: "m" }), {
      ...can,
      canForward: true,
    }),
  ).toEqual(["reply", "forward"]);
  useThemeKind("ios");
  const calls: string[] = [];
  const tree = draw(MessageMenuView, {
    menu: {
      actions: ["forward"],
      palette: null,
      memories: null,
      onAction: (action: string) => calls.push(action),
      onReact: () => undefined,
      onRemoveReaction: () => undefined,
      onOpenMemory: () => undefined,
      onViewAllMemories: () => undefined,
    },
    preview: createElement("View", { testID: "preview" }),
    children: createElement("View", { testID: "bubble" }),
  });
  call(pressable(tree, "Forward"), "onPress");
  expect(calls).toEqual(["forward"]);
});

type Row = Parameters<typeof chatsMatching>[0][number];
const chatRow = (title: string | null, id: string): Row =>
  ({
    chatKey: `key-${id}`,
    summary: { title, conversationId: id },
  }) as unknown as Row;

test("the search bar narrows the chats by title, ignoring case, and an empty search keeps them all", () => {
  const rows = [
    chatRow("Family", "a"),
    chatRow("Work friends", "b"),
    chatRow(null, "club@g.us"),
  ];
  expect(chatsMatching(rows, "")).toBe(rows);
  expect(chatsMatching(rows, "   ")).toBe(rows);
  expect(chatsMatching(rows, "FAM")).toEqual([rows[0]!]);
  expect(chatsMatching(rows, " friends ")).toEqual([rows[1]!]);
  // A chat with no title is found by its id, which is what the list names it.
  expect(chatsMatching(rows, "club")).toEqual([rows[2]!]);
  expect(chatsMatching(rows, "nobody")).toEqual([]);
});

test("the header carries the native search bar, and typing reports what was typed", () => {
  const typed: string[] = [];
  const tree = draw(ForwardSearchBar, {
    onChange: (text: string) => typed.push(text),
  });
  const [bar] = nodes(tree, "Stack.SearchBar");
  expect(bar?.props).toMatchObject({
    placeholder: "Search chats",
    autoCapitalize: "none",
    hideWhenScrolling: false,
  });
  call(bar!, "onChangeText", { nativeEvent: { text: "fam" } });
  expect(typed).toEqual(["fam"]);
});

test("on Android the top app bar's search icon and text take the bar's own colours; iOS keeps the system's", () => {
  const bar = () =>
    nodes(
      draw(ForwardSearchBar, { onChange: () => undefined }),
      "Stack.SearchBar",
    )[0];
  useThemeKind("android");
  expect(bar()?.props).toMatchObject({
    headerIconColor: env.theme.tokens.foreground,
    textColor: env.theme.tokens.foreground,
    hintTextColor: env.theme.tokens.mutedForeground,
  });
  useThemeKind("ios");
  expect(bar()?.props.headerIconColor).toBeUndefined();
});

test("a chat to forward to is a row named for it, which is not pressable for the chat the message came from", () => {
  useThemeKind("ios");
  const picked: string[] = [];
  const row = {
    chatKey: "key-1",
    summary: {
      title: "Family",
      conversationId: "a",
      chatKey: "key-1",
      network: "whatsapp",
    },
  };
  const tree = draw(ChatChoice, {
    row,
    segment: { index: 0, count: 1 },
    disabled: false,
    onPick: () => picked.push("family"),
  });
  const choice = pressable(tree, "Forward to Family");
  expect(choice.props.disabled).toBe(false);
  call(choice, "onPress");
  expect(picked).toEqual(["family"]);
  const source = draw(ChatChoice, {
    row,
    segment: { index: 0, count: 1 },
    disabled: true,
    onPick: () => picked.push("never"),
  });
  expect(pressable(source, "Forward to Family").props.disabled).toBe(true);
});

test("on Android the chats to forward to are one M3 Expressive list group (366010c9): surfaceContainer segments inside the margins, a group's avatar in the 4-sided cookie", () => {
  useThemeKind("android");
  const chat = (key: string, title: string, kind: string) => ({
    chatKey: key,
    summary: {
      title,
      conversationId: key,
      chatKey: key,
      network: "whatsapp",
      kind,
    },
  });
  const draws = [
    chat("a", "Mum", "direct"),
    chat("b", "Badminton Club", "group"),
    chat("c", "Aisha", "direct"),
  ].map((row, index) =>
    draw(ChatChoice, {
      row,
      segment: { index, count: 3 },
      disabled: false,
      onPick: () => undefined,
    }),
  );
  const frames = draws.map((tree) =>
    nodes(tree, "View")
      .map((node) => styleOf(node))
      .find((style) => style.backgroundColor === "#EEEEEE")!,
  );
  for (const frame of frames)
    expect(frame).toMatchObject({ marginHorizontal: 16, overflow: "hidden" });
  expect(frames.map((style) => style.borderTopLeftRadius)).toEqual([16, 4, 4]);
  expect(frames.map((style) => style.borderBottomLeftRadius)).toEqual([
    4, 4, 16,
  ]);
  // The group's avatar is drawn on a shape; the people's are circles with none.
  const cookie = SHAPE_PATHS.cookie4Sided;
  expect(
    draws.map((tree) =>
      nodes(tree, "Path").some((node) => node.props.d === cookie),
    ),
  ).toEqual([false, true, false]);
  useThemeKind("ios");
});

test("a message is read once by its source id, and null when the phone lacks it", async () => {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", connection("whatsapp"));
  const key = chatKeyOf(1);
  fake.timelines.set(key, [message(2), message(1)]);
  const readModel = createReadModel(fake.native);
  const found = await harness
    .client()
    .fetchQuery(
      messageQuery(readModel, connection("whatsapp"), key, "message-1"),
    );
  expect((found as { text: string } | null)?.text).toBe("text 1");
  const none = await harness
    .client()
    .fetchQuery(
      messageQuery(readModel, connection("whatsapp"), key, "message-9"),
    );
  expect(none).toBeNull();
});

test("on Android Forward To is in Google's Settings look: its segments lighter than the page, and the network badge ringed in the segment's colour", () => {
  useThemeKind("android");
  const row = {
    chatKey: "key-1",
    summary: {
      title: "Family",
      conversationId: "a",
      chatKey: "key-1",
      network: "whatsapp",
      kind: "group",
    },
  };
  const tree = draw(
    () =>
      createElement(ListLookProvider, {
        look: "grouped",
        children: createElement(ChatChoice, {
          row,
          segment: { index: 0, count: 1 },
          disabled: false,
          onPick: () => undefined,
        }),
      }) as never,
    {},
  );
  const fills = nodes(tree, "View").map(
    (node) => styleOf(node).backgroundColor,
  );
  // The segment, then the badge's ring, both the grouped segment colour (white in light).
  expect(
    fills.filter((fill) => fill === env.theme.tokens.cardGrouped),
  ).toHaveLength(2);
  expect(fills).not.toContain(env.theme.tokens.card);
  useThemeKind("ios");
});
