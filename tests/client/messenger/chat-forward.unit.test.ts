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
import {
  call,
  draw,
  labelled,
  loadSource,
  useThemeKind,
} from "./conversation.support";
import { createElement } from "./ui.support";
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

test("Forward is listed after Reply, and the menu's row opens the picker", () => {
  expect(menuActions(message(1), { ...can, canForward: true })).toEqual([
    "reply",
    "forward",
    "copy",
    "remember",
  ]);
  expect(menuActions(message(1), can)).not.toContain("forward");
  expect(
    menuActions(message(1, { text: "", media: "m" }), {
      ...can,
      canForward: true,
    }),
  ).toEqual(["reply", "forward"]);
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(MessageMenuView, {
    press: {
      event: message(1),
      mine: false,
      rect: { x: 60, y: 300, width: 240, height: 52 },
      indent: 44,
      lift: () => createElement("View", { testID: "lifted-bubble" }),
    },
    placement: { top: 300, menuLeft: 60, menuWidth: 300 },
    windowWidth: 390,
    bottomRoom: 50,
    actions: ["forward"],
    reactions: null,
    remember: null,
    memories: null,
    onForward: () => calls.push("forward"),
    onClose: () => undefined,
    onStackHeight: () => undefined,
  });
  call(labelled(tree, "Forward")[0]!, "onPress");
  expect(calls).toEqual(["forward"]);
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
