import { afterEach, expect, test } from "bun:test";
import type {
  ListChatsResponse,
  LocalChange,
  ReadTimelineResponse,
} from "@common/contracts/native/read-model";
import { timelineEvents } from "../../../packages/client/messenger/src/features/conversation/timeline";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import {
  chatListQuery,
  timelineQuery,
} from "../../../packages/client/messenger/src/native/queries";
import {
  createReadModel,
  type ReadModel,
} from "../../../packages/client/messenger/src/native/read-model";
import {
  idle,
  queryHarness,
  readAll,
  until,
  type Result,
} from "./query.support";
import {
  FakeDevice,
  chat,
  chatKeyOf,
  connection,
  cursorOf,
  message,
} from "./read-model.support";

const whatsapp = connection("whatsapp");
const instagram = connection("instagram");
const harness = queryHarness();
const mount = (options: unknown) => harness.mount(options);

afterEach(() => harness.reset());

/** Applies native change events as the app's root layout does. */
function bindChanges(readModel: ReadModel): () => void {
  const subscription = readModel.subscribe((change: r<LocalChange>) => {
    void applyChange(harness.client(), readModel, change);
  });
  return () => subscription.remove();
}

function chatKeys(result: r<Result>): string[] {
  return ((result.data?.pages ?? []) as ListChatsResponse[]).flatMap(
    (page: r<ListChatsResponse>) =>
      page.chats.map((summary: r<{ chatKey: string }>) => summary.chatKey),
  );
}

function sequences(result: r<Result>): string[] {
  return timelineEvents(
    (result.data?.pages ?? []) as ReadTimelineResponse[],
  ).map((event: r<{ sequence: string }>) => event.sequence);
}

function device(): FakeDevice {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  fake.open.set("instagram", instagram);
  return fake;
}

test("the chat list reads page after page by native cursor until the last", async () => {
  const fake = device();
  fake.chats.set(
    "whatsapp",
    Array.from({ length: 250 }, (_unused: unknown, index: number) =>
      chat("whatsapp", index, 10_000 - index),
    ),
  );
  const list = mount(chatListQuery(createReadModel(fake.native), whatsapp));
  await readAll(list);

  const result = list.getCurrentResult();
  expect(result.data?.pages).toHaveLength(5);
  expect(chatKeys(result)).toEqual(
    Array.from({ length: 250 }, (_unused: unknown, index: number) =>
      chatKeyOf(index),
    ),
  );
  const requests = fake
    .callsFor("listChats")
    .map((call: r<{ request: Record<string, unknown> }>) => call.request);
  // Each page is read after the cursor the previous page returned.
  expect(
    requests.map((request: r<Record<string, unknown>>) => request.cursor),
  ).toEqual([
    undefined,
    ...((result.data?.pages ?? []) as ListChatsResponse[])
      .slice(0, -1)
      .map((page: r<ListChatsResponse>) => page.nextCursor),
  ]);
  // The handle is sent field by field: the native request schema is strict.
  expect(Object.keys(requests[0] ?? {}).sort()).toEqual([
    "connectionId",
    "generation",
    "limit",
    "network",
  ]);
});

test("the chat list carries each chat's kind, newest sender, people and mute", async () => {
  const fake = device();
  fake.chats.set("whatsapp", [
    {
      ...chat("whatsapp", 1, 50),
      kind: "group",
      lastSender: "Wei Jie",
      memberCount: 12,
      muted: true,
    },
    chat("whatsapp", 2, 40),
  ]);
  const list = mount(chatListQuery(createReadModel(fake.native), whatsapp));
  await readAll(list);
  const [group, direct] = (
    (list.getCurrentResult().data?.pages ?? []) as ListChatsResponse[]
  ).flatMap((page: r<ListChatsResponse>) => page.chats);
  expect(group).toMatchObject({
    kind: "group",
    lastSender: "Wei Jie",
    memberCount: 12,
    muted: true,
  });
  expect(direct).toMatchObject({
    kind: "direct",
    lastSender: null,
    memberCount: null,
    muted: false,
  });
});

test("the muted count, the cache size, the account's names and messages by id are read through the bridge", async () => {
  const fake = device();
  fake.chats.set("whatsapp", [
    { ...chat("whatsapp", 1, 50), muted: true },
    { ...chat("whatsapp", 2, 40), muted: true },
    chat("whatsapp", 3, 30),
  ]);
  fake.cacheSizes.set("whatsapp", { bytes: 4096, files: 3 });
  fake.accountProfiles.set("whatsapp:15550100001", {
    phone: "+1 555-010-0001",
    handle: null,
    name: null,
  });
  fake.timelines.set(chatKeyOf(1), [message(3), message(2), message(1)]);
  const { bridge } = createReadModel(fake.native);
  expect(await bridge.countMutedChats({ ...whatsapp })).toEqual({ muted: 2 });
  expect(await bridge.readMediaCacheSize({ ...whatsapp })).toEqual({
    bytes: 4096,
    files: 3,
  });
  expect(
    await bridge.readAccountProfile({ ...whatsapp, accountId: "15550100001" }),
  ).toEqual({ phone: "+1 555-010-0001", handle: null, name: null });
  const found = await bridge.readMessages({
    ...whatsapp,
    chatKey: chatKeyOf(1),
    messageIds: ["message-2", "message-9"],
  });
  expect(
    found.events.map((event: r<{ messageId: string }>) => event.messageId),
  ).toEqual(["message-2"]);
});

test("a timeline reads older pages by sequence and lists them oldest first", async () => {
  const fake = device();
  const key = chatKeyOf(7);
  fake.timelines.set(
    key,
    Array.from({ length: 230 }, (_unused: unknown, index: number) =>
      message(230 - index),
    ),
  );
  const timeline = mount(
    timelineQuery(createReadModel(fake.native), whatsapp, key),
  );
  await until(timeline, idle);
  expect(sequences(timeline.getCurrentResult())).toEqual(
    Array.from({ length: 100 }, (_unused: unknown, index: number) =>
      String(131 + index),
    ),
  );
  await readAll(timeline);

  expect(sequences(timeline.getCurrentResult())).toEqual(
    Array.from({ length: 230 }, (_unused: unknown, index: number) =>
      String(1 + index),
    ),
  );
  expect(
    fake
      .callsFor("readTimeline", { chatKey: key })
      .map(
        (call: r<{ request: Record<string, unknown> }>) => call.request.before,
      ),
  ).toEqual([undefined, cursorOf(message(131)), cursorOf(message(31))]);
});

test("a change event refetches the named connection's mounted list and chat only", async () => {
  const fake = device();
  const [quiet, busy] = [chatKeyOf(1), chatKeyOf(2)];
  fake.chats.set("whatsapp", [
    chat("whatsapp", 1, 50),
    chat("whatsapp", 2, 40),
  ]);
  fake.chats.set("instagram", [chat("instagram", 3, 45)]);
  fake.timelines.set(quiet, [message(50)]);
  fake.timelines.set(busy, [message(40)]);
  const readModel = createReadModel(fake.native);
  const stop = bindChanges(readModel);
  const list = mount(chatListQuery(readModel, whatsapp));
  const other = mount(chatListQuery(readModel, instagram));
  const busyTimeline = mount(timelineQuery(readModel, whatsapp, busy));
  const quietTimeline = mount(timelineQuery(readModel, whatsapp, quiet));
  for (const observer of [list, other, busyTimeline, quietTimeline])
    await until(observer, idle);
  const before = fake.calls.length;

  // A new message in `busy` moves it to the top of WhatsApp's list.
  fake.timelines.set(busy, [message(60), message(40)]);
  fake.chats.set("whatsapp", [
    chat("whatsapp", 2, 60),
    chat("whatsapp", 1, 50),
  ]);
  fake.emit({ ...whatsapp, chatKeys: [busy], maxSequence: "60" });

  const listed = await until(
    list,
    (result: r<Result>) => idle(result) && chatKeys(result)[0] === busy,
  );
  const read = await until(
    busyTimeline,
    (result: r<Result>) => idle(result) && sequences(result).includes("60"),
  );
  expect(chatKeys(listed)).toEqual([busy, quiet]);
  expect(sequences(read)).toEqual(["40", "60"]);
  expect(
    fake.calls
      .slice(before)
      .map((call: r<{ network: string; method: string }>) => [
        call.network,
        call.method,
      ]),
  ).toEqual([
    ["whatsapp", "listChats"],
    ["whatsapp", "readTimeline"],
  ]);
  expect(fake.callsFor("readTimeline", { chatKey: quiet })).toHaveLength(1);
  expect(fake.callsFor("listChats", { network: "instagram" })).toHaveLength(1);
  stop();
  expect(fake.listening()).toBe(false);
});

test("a change for another generation or connection reads nothing for these queries, nor does one after unbinding", async () => {
  const fake = device();
  const key = chatKeyOf(4);
  fake.chats.set("whatsapp", [chat("whatsapp", 4, 10)]);
  fake.timelines.set(key, [message(10)]);
  const readModel = createReadModel(fake.native);
  const stop = bindChanges(readModel);
  for (const observer of [
    mount(chatListQuery(readModel, whatsapp)),
    mount(timelineQuery(readModel, whatsapp, key)),
  ])
    await until(observer, idle);
  const before = fake.calls.length;

  // Nothing is cached under these keys, so nothing is read.
  fake.emit({
    ...connection("whatsapp", "h".repeat(48)),
    chatKeys: [key],
    maxSequence: null,
  });
  fake.emit({ ...instagram, chatKeys: [key], maxSequence: "3" });
  fake.emit({ ...whatsapp, chatKeys: ["not a chat key"], maxSequence: null });
  stop();
  expect(fake.listening()).toBe(false);
  fake.emit({ ...whatsapp, chatKeys: [key], maxSequence: null });
  await Promise.resolve();
  expect(fake.calls.length).toBe(before);
});
