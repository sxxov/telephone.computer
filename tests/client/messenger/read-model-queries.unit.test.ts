import { afterEach, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type {
  ListChatsResponse,
  ReadTimelineResponse,
} from "@common/contracts/native/read-model";
import { timelineEvents } from "../../../packages/client/messenger/src/features/conversation/timeline";
import {
  chatListQuery,
  timelineQuery,
} from "../../../packages/client/messenger/src/native/queries";
import {
  bindReadModelChanges,
  createReadModel,
  readModelKeys,
} from "../../../packages/client/messenger/src/native/read-model";
import {
  FakeDevice,
  chat,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";

// The TanStack Query the screens' hooks run on. The package is the app's
// dependency, not the test's, so its types are declared here.
type Result = {
  status: "pending" | "success" | "error";
  data?: { pages: unknown[] };
  isFetching: boolean;
  hasNextPage: boolean;
};
type Observer = {
  subscribe(listener: (result: r<Result>) => void): () => void;
  getCurrentResult(): Result;
  fetchNextPage(): Promise<Result>;
};
type QueryClientLike = {
  getQueryState(
    key: readonly unknown[],
  ): { isInvalidated: boolean } | undefined;
  invalidateQueries(
    filters: r<{ queryKey: readonly unknown[]; exact: boolean }>,
  ): Promise<void>;
  clear(): void;
};
type ReactQuery = {
  QueryClient: new (config: unknown) => QueryClientLike;
  InfiniteQueryObserver: new (
    client: QueryClientLike,
    options: unknown,
  ) => Observer;
};
const tanstack = (await import(
  realpathSync(
    Bun.resolveSync(
      "@tanstack/react-query",
      fileURLToPath(
        new URL(
          "../../../packages/client/messenger/src/api/query.ts",
          import.meta.url,
        ),
      ),
    ),
  )
)) as ReactQuery;

const whatsapp = connection("whatsapp");
const instagram = connection("instagram");
const mounted: (() => void)[] = [];
let client = newClient();

function newClient(): QueryClientLike {
  return new tanstack.QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  client.clear();
  client = newClient();
});

/** Mounts an observer the way a screen's hook does. */
function mount(options: unknown): Observer {
  const observer = new tanstack.InfiniteQueryObserver(client, options);
  mounted.push(observer.subscribe(() => undefined));
  return observer;
}

function until(
  observer: Observer,
  done: (result: r<Result>) => boolean,
): Promise<r<Result>> {
  return new Promise((resolve) => {
    const current = observer.getCurrentResult();
    if (done(current)) return resolve(current);
    const stop = observer.subscribe((result: r<Result>) => {
      if (!done(result)) return;
      stop();
      resolve(result);
    });
  });
}

const idle = (result: r<Result>) =>
  result.status === "success" && !result.isFetching;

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
  await until(list, idle);
  while (list.getCurrentResult().hasNextPage) await list.fetchNextPage();

  const result = list.getCurrentResult();
  expect(result.data?.pages).toHaveLength(3);
  expect(chatKeys(result)).toEqual(
    Array.from({ length: 250 }, (_unused: unknown, index: number) =>
      chatKeyOf(index),
    ),
  );
  const requests = fake
    .callsFor("listChats")
    .map((call: r<{ request: Record<string, unknown> }>) => call.request);
  expect(
    requests.map((request: r<Record<string, unknown>>) => request.cursor),
  ).toEqual([undefined, "100", "200"]);
  // The handle is sent field by field: the native request schema is strict.
  expect(Object.keys(requests[0] ?? {}).sort()).toEqual([
    "connectionId",
    "generation",
    "limit",
    "network",
  ]);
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
  while (timeline.getCurrentResult().hasNextPage)
    await timeline.fetchNextPage();

  expect(sequences(timeline.getCurrentResult())).toEqual(
    Array.from({ length: 230 }, (_unused: unknown, index: number) =>
      String(1 + index),
    ),
  );
  expect(
    fake
      .callsFor("readTimeline", { chatKey: key })
      .map(
        (call: r<{ request: Record<string, unknown> }>) =>
          call.request.beforeSeq,
      ),
  ).toEqual([undefined, "131", "31"]);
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
  const stop = bindReadModelChanges(client, readModel);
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

test("a change names only its own generation's queries, and nothing after unbinding", () => {
  const fake = device();
  const readModel = createReadModel(fake.native);
  const key = chatKeyOf(4);
  const keys = [
    readModelKeys.chats(whatsapp),
    readModelKeys.timeline(whatsapp, key),
  ];
  const invalidated: unknown[] = [];
  const recorder = {
    invalidateQueries: async (
      filters: r<{ queryKey: readonly unknown[]; exact: boolean }>,
    ) => {
      invalidated.push(filters);
    },
  };
  const stop = bindReadModelChanges(recorder, readModel);
  fake.emit({ ...whatsapp, chatKeys: [key], maxSequence: null });
  expect(invalidated).toEqual(
    keys.map((queryKey: readonly unknown[]) => ({ queryKey, exact: true })),
  );

  invalidated.length = 0;
  const reopened = connection("whatsapp", "h".repeat(48));
  fake.emit({ ...reopened, chatKeys: [key], maxSequence: null });
  fake.emit({ ...instagram, chatKeys: [key], maxSequence: "3" });
  fake.emit({ ...whatsapp, chatKeys: ["not a chat key"], maxSequence: null });
  // Each names its own queries; the invalid hint is dropped.
  expect(invalidated).toEqual(
    [
      readModelKeys.chats(reopened),
      readModelKeys.timeline(reopened, key),
      readModelKeys.chats(instagram),
      readModelKeys.timeline(instagram, key),
    ].map((queryKey: readonly unknown[]) => ({ queryKey, exact: true })),
  );

  invalidated.length = 0;
  stop();
  fake.emit({ ...whatsapp, chatKeys: [key], maxSequence: null });
  expect(invalidated).toEqual([]);
});
