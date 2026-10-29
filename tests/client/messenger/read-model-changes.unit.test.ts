import { afterEach, expect, test } from "bun:test";
import type {
  ChatSummary,
  ListChatsResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { mergeChats } from "../../../packages/client/messenger/src/features/chats/merge";
import { timelineEvents } from "../../../packages/client/messenger/src/features/conversation/timeline";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import {
  chatListQuery,
  timelineQuery,
  type TimelinePage,
} from "../../../packages/client/messenger/src/native/queries";
import {
  createReadModel,
  type ReadModel,
} from "../../../packages/client/messenger/src/native/read-model";
import {
  revalidateTimelinePage,
  staleOnScreen,
} from "../../../packages/client/messenger/src/native/timeline-refresh";
import {
  idle,
  queryHarness,
  readAll,
  until,
  type Observer,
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
const key = chatKeyOf(1);
const harness = queryHarness();
afterEach(() => harness.reset());

function setup(): { fake: FakeDevice; readModel: ReadModel } {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  return { fake, readModel: createReadModel(fake.native) };
}

/** Native reads made while `work` runs. */
async function reads(fake: r<FakeDevice>, work: () => Promise<void>) {
  const before = fake.calls.length;
  await work();
  return fake.calls
    .slice(before)
    .map((call: r<{ method: string }>) => call.method);
}

function change(chatKeys: readonly string[]) {
  return { ...whatsapp, chatKeys: [...chatKeys], maxSequence: null };
}

// ---- timeline

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_unused: unknown, index: number) =>
    String(from + index),
  );

function history(fake: wr<FakeDevice>, newest: number): void {
  fake.timelines.set(
    key,
    Array.from({ length: newest }, (_unused: unknown, index: number) =>
      message(newest - index),
    ),
  );
}

function pages(observer: Observer): TimelinePage[] {
  return (observer.getCurrentResult().data?.pages ?? []) as TimelinePage[];
}

function shown(observer: Observer): readonly r<TimelineEvent>[] {
  return timelineEvents(pages(observer));
}

async function openTimeline(readModel: ReadModel): Promise<Observer> {
  const timeline = harness.mount(timelineQuery(readModel, whatsapp, key));
  await readAll(timeline);
  return timeline;
}

test("one new message after ten loaded timeline pages costs one read and keeps every page", async () => {
  const { fake, readModel } = setup();
  history(fake, 1_000);
  const timeline = await openTimeline(readModel);
  expect(pages(timeline)).toHaveLength(10);

  history(fake, 1_001);
  const made = await reads(fake, () =>
    applyChange(harness.client(), readModel, change([key])),
  );

  expect(made).toEqual(["readTimeline"]);
  expect(
    shown(timeline).map((event: r<TimelineEvent>) => event.sequence),
  ).toEqual(range(1, 1_001));
  // Rows below the fresh page may have been edited: they are read again on screen.
  expect(pages(timeline).map((page: r<TimelinePage>) => page.stale)).toEqual([
    false,
    ...Array.from({ length: 9 }, () => true),
    true,
  ]);
  expect(timeline.getCurrentResult().hasNextPage).toBe(false);
});

test("a burst of new messages reads at most three pages; past that the timeline starts again from the newest", async () => {
  const { fake, readModel } = setup();
  history(fake, 1_000);
  const timeline = await openTimeline(readModel);

  history(fake, 1_250);
  const burst = await reads(fake, () =>
    applyChange(harness.client(), readModel, change([key])),
  );
  expect(burst).toHaveLength(3);
  expect(
    shown(timeline).map((event: r<TimelineEvent>) => event.sequence),
  ).toEqual(range(1, 1_250));

  history(fake, 1_600);
  const flood = await reads(fake, () =>
    applyChange(harness.client(), readModel, change([key])),
  );
  expect(flood).toHaveLength(3);
  expect(
    shown(timeline).map((event: r<TimelineEvent>) => event.sequence),
  ).toEqual(range(1_301, 1_600));
  // Scrolling up reads on from the oldest fresh row, without a gap.
  await timeline.fetchNextPage();
  expect(
    shown(timeline).map((event: r<TimelineEvent>) => event.sequence),
  ).toEqual(range(1_201, 1_600));
});

test("an edit or removal of an older message is read again once its page is on screen", async () => {
  const { fake, readModel } = setup();
  history(fake, 1_000);
  const timeline = await openTimeline(readModel);
  // The read model folds both into the original row (M1): no new timeline row.
  fake.timelines.set(
    key,
    (fake.timelines.get(key) ?? []).map((event: r<TimelineEvent>) =>
      event.sequence === "350"
        ? { ...event, text: "", removed: true }
        : event.sequence === "352"
          ? { ...event, text: "edited", edited: true }
          : event,
    ),
  );
  const head = await reads(fake, () =>
    applyChange(harness.client(), readModel, change([key])),
  );
  expect(head).toEqual(["readTimeline"]);
  const before = shown(timeline).find(
    (event: r<TimelineEvent>) => event.sequence === "350",
  );
  expect(before?.removed).toBe(false);

  const data = timeline.getCurrentResult().data;
  if (data === undefined) throw new Error("Timeline not loaded");
  const onScreen = staleOnScreen(
    data as { pages: TimelinePage[]; pageParams: unknown[] },
    "360",
    "340",
  );
  expect(onScreen).toEqual([cursorOf(message(401))]);
  const shownAgain = await reads(fake, async () => {
    for (const pageParam of onScreen)
      await revalidateTimelinePage(
        harness.client(),
        readModel.bridge,
        whatsapp,
        key,
        pageParam,
      );
  });
  expect(shownAgain).toEqual(["readTimeline"]);
  const after = shown(timeline);
  expect(
    after.find((event: r<TimelineEvent>) => event.sequence === "350"),
  ).toMatchObject({ removed: true, text: "" });
  expect(
    after.find((event: r<TimelineEvent>) => event.sequence === "352"),
  ).toMatchObject({ edited: true, text: "edited" });
  expect(after.map((event: r<TimelineEvent>) => event.sequence)).toEqual(
    range(1, 1_000),
  );
});

test("a message the source tells late lands at its own time among the loaded ones, and the pages after it still read on without a gap", async () => {
  const { fake, readModel } = setup();
  history(fake, 300);
  const timeline = await openTimeline(readModel);
  expect(
    shown(timeline).map((event: r<TimelineEvent>) => event.sequence),
  ).toEqual(range(1, 300));
  // The phone sends history: a message sent between 250 and 251, observed last, so it has the highest sequence.
  const late = message(301, {
    sentAt: new Date(Date.parse(message(250).sentAt) + 30_000).toISOString(),
    text: "late",
  });
  fake.timelines.set(key, [late, ...(fake.timelines.get(key) ?? [])]);
  await applyChange(harness.client(), readModel, change([key]));

  const data = timeline.getCurrentResult().data;
  if (data === undefined) throw new Error("Timeline not loaded");
  // The stale page holding the late message's place is on screen: it is read again and takes the message in.
  const onScreen = staleOnScreen(
    data as { pages: TimelinePage[]; pageParams: unknown[] },
    "290",
    "240",
  );
  for (const pageParam of onScreen)
    await revalidateTimelinePage(
      harness.client(),
      readModel.bridge,
      whatsapp,
      key,
      pageParam,
    );
  const sequences = shown(timeline).map(
    (event: r<TimelineEvent>) => event.sequence,
  );
  // In time order, the late message is between 250 and 251, not at the bottom with the newest.
  expect(sequences).toEqual([...range(1, 250), "301", ...range(251, 300)]);
});

// ---- chat list

/** `count` chats, newest activity first: chat i's newest message is at minute 100,000 - i. */
function chatList(fake: wr<FakeDevice>, count: number): void {
  fake.chats.set(
    "whatsapp",
    Array.from({ length: count }, (_unused: unknown, index: number) =>
      chat("whatsapp", index, 100_000 - index),
    ),
  );
}

function deviceOrder(fake: r<FakeDevice>): string[] {
  return fake
    .order("whatsapp")
    .map((summary: r<ChatSummary>) => summary.chatKey);
}

/** Moves chats to the top, newest first, as new messages do. */
function newMessages(
  fake: wr<FakeDevice>,
  indexes: readonly number[],
): string[] {
  const keys = indexes.map(chatKeyOf);
  const all = fake.chats.get("whatsapp") ?? [];
  const moved = indexes.map((index: number, order: number) =>
    chat("whatsapp", index, 200_000 - order),
  );
  fake.chats.set("whatsapp", [
    ...moved,
    ...all.filter((summary: r<ChatSummary>) => !keys.includes(summary.chatKey)),
  ]);
  return keys;
}

/** The rows the list shows, as the screen merges them. */
function listed(observer: Observer): string[] {
  const result = observer.getCurrentResult();
  const cached = ((result.data?.pages ?? []) as ListChatsResponse[]).flatMap(
    (page: r<ListChatsResponse>) => page.chats,
  );
  return mergeChats([
    {
      connection: { version: 1, ...whatsapp },
      chats: cached,
      more: result.hasNextPage,
    },
  ]).rows.map((row: r<{ chatKey: string }>) => row.chatKey);
}

async function openList(readModel: ReadModel, pagesToRead: number) {
  const list = harness.mount(chatListQuery(readModel, whatsapp));
  await until(list, idle);
  for (let page = 1; page < pagesToRead; page++) await list.fetchNextPage();
  return list;
}

test("a new message in a chat far down ten loaded pages costs one read, without duplicates or gaps", async () => {
  const { fake, readModel } = setup();
  chatList(fake, 600);
  const list = await openList(readModel, 10);
  expect(listed(list)).toHaveLength(500);

  const changed = newMessages(fake, [400]);
  const made = await reads(fake, () =>
    applyChange(harness.client(), readModel, change(changed)),
  );

  expect(made).toEqual(["listChats"]);
  expect(listed(list)).toEqual(deviceOrder(fake).slice(0, 500));
  await readAll(list);
  expect(listed(list)).toEqual(deviceOrder(fake));
});

test("the user writing in a chat from their phone moves it to the top, and reading it clears its unread count, each at one change", async () => {
  const { fake, readModel } = setup();
  const chatAt = (index: number, unreadCount: number): ChatSummary => ({
    ...chat("whatsapp", index, 100_000 - index),
    unreadCount,
  });
  const first = chatAt(0, 0);
  const second = chatAt(1, 0);
  const third = chatAt(2, 3);
  fake.chats.set("whatsapp", [first, second, third]);
  const list = await openList(readModel, 1);
  const unread = () =>
    ((list.getCurrentResult().data?.pages ?? []) as ListChatsResponse[])
      .flatMap((page: r<ListChatsResponse>) => page.chats)
      .map((summary: r<ChatSummary>) => summary.unreadCount);
  expect(listed(list)).toEqual([first, second, third].map((c) => c.chatKey));
  expect(unread()).toEqual([0, 0, 3]);

  // The user wrote in the third chat from their phone: it is newest, its last message is theirs, and the three stay unread.
  fake.chats.set("whatsapp", [
    {
      ...third,
      lastEvent: message(200_000, { senderId: "account", fromMe: true }),
    },
    first,
    second,
  ]);
  await applyChange(harness.client(), readModel, change([third.chatKey]));
  expect(listed(list)).toEqual([third, first, second].map((c) => c.chatKey));
  expect(unread()).toEqual([3, 0, 0]);

  // They read it on their phone: the same chat, the same place, nothing unread.
  fake.chats.set("whatsapp", [
    {
      ...third,
      unreadCount: 0,
      lastEvent: message(200_000, { senderId: "account", fromMe: true }),
    },
    first,
    second,
  ]);
  await applyChange(harness.client(), readModel, change([third.chatKey]));
  expect(listed(list)).toEqual([third, first, second].map((c) => c.chatKey));
  expect(unread()).toEqual([0, 0, 0]);
});

test("a burst naming 150 chats reads at most three pages and keeps the list exact", async () => {
  const { fake, readModel } = setup();
  chatList(fake, 600);
  const list = await openList(readModel, 10);

  const changed = newMessages(
    fake,
    Array.from(
      { length: 150 },
      (_unused: unknown, index: number) => 450 - index,
    ),
  );
  const made = await reads(fake, () =>
    applyChange(harness.client(), readModel, change(changed)),
  );

  expect(made.length).toBeLessThanOrEqual(3);
  const shownNow = listed(list);
  expect(shownNow).toEqual(deviceOrder(fake).slice(0, shownNow.length));
  await readAll(list);
  expect(listed(list)).toEqual(deviceOrder(fake));
});

test("an edit or removal in a loaded chat costs one read and cuts the list back to the fresh top", async () => {
  const { fake, readModel } = setup();
  chatList(fake, 300);
  const list = await openList(readModel, 6);
  // Chat 200's newest message is edited: same place, new preview. Chat 10's
  // newest message is removed: it falls to its previous message, far below.
  fake.chats.set(
    "whatsapp",
    (fake.chats.get("whatsapp") ?? []).map((summary: r<ChatSummary>) =>
      summary.chatKey === chatKeyOf(200)
        ? {
            ...summary,
            lastEvent: message(100_000 - 200, { text: "edited" }),
          }
        : summary.chatKey === chatKeyOf(10)
          ? chat("whatsapp", 10, 100_000 - 290)
          : summary,
    ),
  );

  const made = await reads(fake, () =>
    applyChange(
      harness.client(),
      readModel,
      change([chatKeyOf(10), chatKeyOf(200)]),
    ),
  );

  expect(made).toEqual(["listChats"]);
  const shownNow = listed(list);
  expect(shownNow).toEqual(deviceOrder(fake).slice(0, shownNow.length));
  await readAll(list);
  expect(listed(list)).toEqual(deviceOrder(fake));
  const summaries = (
    (list.getCurrentResult().data?.pages ?? []) as ListChatsResponse[]
  ).flatMap((page: r<ListChatsResponse>) => page.chats);
  expect(
    summaries.find(
      (summary: r<ChatSummary>) => summary.chatKey === chatKeyOf(200),
    )?.lastEvent?.text,
  ).toBe("edited");
});

test("past three reads without reaching the cached list, the fresh top replaces it and scrolling reads on", async () => {
  const { fake, readModel } = setup();
  chatList(fake, 900);
  const list = await openList(readModel, 10);

  const changed = newMessages(
    fake,
    Array.from(
      { length: 300 },
      (_unused: unknown, index: number) => 899 - index,
    ),
  );
  const made = await reads(fake, () =>
    applyChange(harness.client(), readModel, change(changed)),
  );

  expect(made).toHaveLength(3);
  expect(listed(list)).toEqual(deviceOrder(fake).slice(0, 300));
  await readAll(list);
  expect(listed(list)).toEqual(deviceOrder(fake));
});
