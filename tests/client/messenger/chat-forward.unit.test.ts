import { afterEach, expect, test } from "bun:test";
import type { ReadMediaResponse } from "@common/contracts/native/media";
import {
  forwardable,
  planForward,
  sendForward,
  type ForwardBridge,
} from "../../../packages/client/messenger/src/features/conversation/forward";
import { messageQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { chatsMatching } from "../../../packages/client/messenger/src/features/conversation/forward-search";
import {
  forwardItems,
  forwardKey,
  forwardNote,
  forwardStatus,
} from "../../../packages/client/messenger/src/features/conversation/forward-list";
import { forwardTo } from "../../../packages/client/messenger/src/features/conversation/forward-pick";
import { mergeChats } from "../../../packages/client/messenger/src/features/chats/merge";
import type { ChatListRow } from "../../../packages/client/messenger/src/features/chats/merge";
import {
  FakeDevice,
  chat,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";
import { queryHarness } from "./query.support";

// Forwarding one message to one chat (M14): what is offered, what a message
// sends, how the pick is confirmed and how it goes out. The picker's own
// structure is in chat-forward-picker.unit.test.ts.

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

/** Chat list rows for these titles, newest first, on one WhatsApp account; "group:" starts a group's title. */
function rowsOf(titles: readonly string[]): readonly ChatListRow[] {
  const whatsapp = { version: 1 as const, ...connection("whatsapp") };
  const chats = titles.map((title, index) => ({
    ...chat("whatsapp", index + 1, 30 - index),
    title: title.replace("group:", ""),
    kind: title.startsWith("group:") ? ("group" as const) : ("direct" as const),
  }));
  return mergeChats([{ connection: whatsapp, chats, more: false }])
    .rows as readonly ChatListRow[];
}

test("the picker lists the chats with their chat app, a group's marked, the chat the message came from too but off, narrowed by the search, in name order under their letters as Choose Chats lists them (AD1-19)", () => {
  const rows = rowsOf(["Mum", "group:Family", "Work friends"]);
  const [mum, family] = rows;
  const everything = forwardItems(rows, "", "no-such-chat");
  expect(everything.map((item) => item.name)).toEqual([
    "Family",
    "Mum",
    "Work friends",
  ]);
  expect(everything.map((item) => item.group)).toEqual(["F", "M", "W"]);
  expect(everything.map((item) => item.subtitle)).toEqual([
    "Group · WhatsApp",
    "WhatsApp",
    "WhatsApp",
  ]);
  expect(everything.map((item) => item.kind)).toEqual([
    "group",
    "person",
    "person",
  ]);
  expect(everything.every((item) => item.badge === "whatsapp")).toBe(true);
  expect(everything[1]).toMatchObject({ key: forwardKey(mum!) });
  expect(everything.some((item) => item.disabled)).toBe(false);
  // The chat the message is from is listed, off, and says so; the others can be picked.
  const fromFamily = forwardItems(rows, "", family!.chatKey);
  expect(fromFamily.map((item) => item.name)).toEqual([
    "Family",
    "Mum",
    "Work friends",
  ]);
  expect(fromFamily.map((item) => item.disabled)).toEqual([true, false, false]);
  expect(fromFamily[0]?.subtitle).toBe("The message is from this chat");
  expect(fromFamily[1]?.subtitle).toBe("WhatsApp");
  // The search narrows by title, ignoring case, and the source is in it like any chat.
  expect(
    forwardItems(rows, "FRIEND", mum!.chatKey).map((item) => item.name),
  ).toEqual(["Work friends"]);
  expect(
    forwardItems(rows, "mum", mum!.chatKey).map((item) => [
      item.name,
      item.disabled,
    ]),
  ).toEqual([["Mum", true]]);
});

const read = {
  count: 3,
  query: "",
  reading: null,
  hasMore: false,
  loadingMore: false,
  onMore: () => undefined,
  onRetry: () => undefined,
} as const;

test("the list says what it is doing: reading, past its budget with Try again, no chat or no match, and more to read", () => {
  // Nothing to say while the chats are all there.
  expect(forwardStatus(read)).toBeUndefined();
  expect(forwardStatus({ ...read, count: 0, reading: "reading" })).toEqual({
    state: "loading",
    label: "Reading chats…",
  });
  expect(
    forwardStatus({ ...read, count: 0, loadingMore: true, hasMore: true }),
  ).toMatchObject({ state: "loading", label: "Reading chats…" });
  expect(forwardStatus({ ...read, loadingMore: true })).toEqual({
    state: "loading",
    label: "Loading more chats…",
  });
  let retried = 0;
  const overdue = forwardStatus({
    ...read,
    count: 0,
    reading: "overdue",
    onRetry: () => (retried += 1),
  });
  expect(overdue).toMatchObject({
    state: "failed",
    label: "Reading your chats is taking longer than it should.",
  });
  if (overdue?.state === "failed") overdue.onRetry();
  expect(retried).toBe(1);
  expect(forwardStatus({ ...read, count: 0 })).toEqual({
    state: "empty",
    label: "No other chats to forward to.",
  });
  expect(forwardStatus({ ...read, count: 0, query: " zzz " })).toEqual({
    state: "empty",
    label: "No chats match.",
  });
  // More chats than loaded: a button for assistive technology, also when the search matched none of those loaded.
  let more = 0;
  for (const count of [3, 0]) {
    const status = forwardStatus({
      ...read,
      count,
      query: count === 0 ? "zzz" : "",
      hasMore: true,
      onMore: () => (more += 1),
    });
    expect(status).toMatchObject({ state: "more", label: "More chats" });
    if (status?.state === "more") status.onMore();
  }
  expect(more).toBe(2);
});

test("a message that cannot go yet says why above the chats", () => {
  expect(
    forwardNote({ kind: "ready", send: { kind: "text", text: "hi" } }),
  ).toBeUndefined();
  expect(forwardNote({ kind: "preparing" })).toBe("Getting the file ready…");
  expect(forwardNote({ kind: "empty" })).toBe(
    "There's nothing in this message to forward.",
  );
  expect(
    forwardNote({ kind: "unavailable", text: "This message was removed." }),
  ).toBe("This message was removed.");
});

/** A pick whose dialogs answer as told and whose sends and openings are logged. */
function picking(
  answers: r<{
    confirm?: boolean;
    send?: "sent" | "unavailable" | "refused";
  }> = {},
) {
  const log: string[] = [];
  return {
    log,
    pick: {
      confirm: (options: r<{ title: string; confirmLabel: string }>) => {
        log.push(`confirm ${options.title} / ${options.confirmLabel}`);
        return Promise.resolve(answers.confirm ?? true);
      },
      tell: (options: r<{ title: string; message?: string }>) => {
        log.push(`tell ${options.title}: ${options.message ?? ""}`);
        return Promise.resolve(undefined);
      },
      send: (_row: r<ChatListRow>, send: r<{ kind: string }>) => {
        log.push(`send ${send.kind}`);
        return Promise.resolve(answers.send ?? "sent");
      },
      open: (row: r<ChatListRow>) => log.push(`open ${row.summary.title}`),
    },
  };
}

const readyPlan = {
  kind: "ready",
  send: { kind: "text", text: "see you" },
} as const;

test("picking a chat asks 'Forward to <title>?', sends on Forward and opens the chat it went to", async () => {
  const [family] = rowsOf(["Family"]);
  const { log, pick } = picking();
  expect(await forwardTo(pick, family!, readyPlan)).toBe("sent");
  expect(log).toEqual([
    "confirm Forward to Family? / Forward",
    "send text",
    "open Family",
  ]);
});

test("Cancel sends nothing, and a message that is not ready is not asked about", async () => {
  const [family] = rowsOf(["Family"]);
  const no = picking({ confirm: false });
  expect(await forwardTo(no.pick, family!, readyPlan)).toBe("cancelled");
  expect(no.log).toEqual(["confirm Forward to Family? / Forward"]);
  for (const plan of [
    { kind: "preparing" },
    { kind: "empty" },
    { kind: "unavailable", text: "This message was removed." },
  ] as const) {
    const waiting = picking();
    expect(await forwardTo(waiting.pick, family!, plan)).toBe("waiting");
    expect(waiting.log).toEqual([]);
  }
});

test("a forward the chat app cannot take says why in 'Couldn't forward' and stays, the two failures in their own words", async () => {
  const [family] = rowsOf(["Family"]);
  const away = picking({ send: "unavailable" });
  expect(await forwardTo(away.pick, family!, readyPlan)).toBe("failed");
  expect(away.log).toEqual([
    "confirm Forward to Family? / Forward",
    "send text",
    "tell Couldn't forward: The chat app isn't reachable right now. Try again in a moment.",
  ]);
  const never = picking({ send: "refused" });
  expect(await forwardTo(never.pick, family!, readyPlan)).toBe("failed");
  expect(never.log.at(-1)).toBe(
    "tell Couldn't forward: This chat can't take that message.",
  );
  // Nothing was opened for either.
  expect(
    [...away.log, ...never.log].some((line) => line.startsWith("open")),
  ).toBe(false);
});
