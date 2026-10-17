import { afterEach, expect, test } from "bun:test";
import type { ReadMessageInfoResponse } from "@common/contracts/native/message-actions";
import type { ReadStarredResponse } from "@common/contracts/native/message-actions";
import type { Profile } from "@common/contracts/native/read-model";
import {
  showsStarred,
  starredCount,
  starredEvents,
  starredSenders,
} from "../../../packages/client/messenger/src/features/chat-settings/starred";
import {
  infoRefs,
  infoSections,
} from "../../../packages/client/messenger/src/features/conversation/message-info";
import { menuActions } from "../../../packages/client/messenger/src/features/conversation/message-menu";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import {
  messageInfoQuery,
  starredQuery,
  starsQuery,
} from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { withChatFeatures } from "./chat-features.support";
import {
  call,
  draw,
  labelled,
  loadSource,
  nodes,
  text,
  useThemeKind,
} from "./conversation.support";
import "./message-menu.support";
import { onAndroid, onIos } from "./message-menu.support";
import { createElement, pressable, render, symbols } from "./ui.support";
import { queryHarness, readAll } from "./query.support";
import {
  FakeDevice,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";

// Message info and stars in the long-press menu and chat settings (M14): which
// rows the menu offers, how a message's receipts read, and how the starred
// messages are read and counted.

const MessageMenuView = await loadSource(
  "features/conversation/components/MessageMenuView.tsx",
  "MessageMenuView",
);
const MessageInfoForm = await loadSource(
  "features/conversation/components/MessageInfoForm.tsx",
  "MessageInfoForm",
);
const StarredGroup = await loadSource(
  "features/chat-settings/components/StarredGroup.tsx",
  "StarredGroup",
);

const harness = queryHarness();
afterEach(() => harness.reset());

const NOW = Date.parse(message(9).sentAt);
const can = { canReply: true, canRemember: true };

test("Message info is offered for the account's own message where the chat reports receipts, and Star follows the chat's stars", () => {
  expect(menuActions(message(1), { ...can, canInfo: true })).toEqual([
    "reply",
    "copy",
    "info",
    "remember",
  ]);
  expect(menuActions(message(1), can)).toEqual(["reply", "copy", "remember"]);
  expect(
    menuActions(message(1), { ...can, stars: { starred: false } }).at(-1),
  ).toBe("star");
  expect(
    menuActions(message(1), { ...can, stars: { starred: true } }).at(-1),
  ).toBe("unstar");
  // A photo with no caption can be starred and replied to, but not copied or remembered.
  expect(
    menuActions(message(1, { text: "", media: "m" }), {
      ...can,
      canInfo: true,
      stars: { starred: false },
    }),
  ).toEqual(["reply", "info", "star"]);
  // A removed message has no action.
  expect(
    menuActions(message(1, { removed: true }), { ...can, canInfo: true }),
  ).toEqual([]);
});

function menu(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  useThemeKind("ios");
  const tree = draw(MessageMenuView, {
    menu: {
      actions: ["reply", "copy", "info", "remember", "unstar"],
      palette: null,
      memories: null,
      onAction: (action: string) => calls.push(action),
      onReact: () => undefined,
      onRemoveReaction: () => undefined,
      onOpenMemory: () => undefined,
      onViewAllMemories: () => undefined,
      ...extra,
    },
    preview: createElement("View", { testID: "preview" }),
    children: createElement("View", { testID: "bubble" }),
  });
  return { tree, calls };
}

test("the menu draws Message info and Unstar with their items, and each runs its own action", () => {
  const { tree, calls } = menu();
  call(pressable(tree, "Message info"), "onPress");
  call(pressable(tree, "Unstar"), "onPress");
  expect(calls).toEqual(["info", "unstar"]);
  const starred = menu({ actions: ["star"] });
  expect(
    nodes(starred.tree, "Pressable").map(
      (item) => item.props.accessibilityLabel,
    ),
  ).toEqual(["Star"]);
  call(pressable(starred.tree, "Star"), "onPress");
  expect(starred.calls).toEqual(["star"]);
  // Message info has the Info symbol on both platforms' tables.
  expect(
    nodes(menu().tree, "SwiftButton").find(
      (item) => item.props.label === "Message info",
    )?.props.systemImage,
  ).toBe("info.circle");
});

const whatsapp = connection("whatsapp");
const profile = (userId: string, fields: r<Partial<Profile>>): Profile => ({
  userId,
  name: null,
  businessName: null,
  pushName: null,
  phone: null,
  avatar: null,
  ...fields,
});

const info: ReadMessageInfoResponse = {
  kind: "found",
  mine: true,
  sentAt: "2026-10-01T00:09:00.000Z",
  read: {
    total: 5,
    people: [
      { userId: "mum", at: "2026-10-01T00:20:00.000Z" },
      { userId: "wei", at: "2026-10-01T00:30:00.000Z" },
    ],
  },
  delivered: {
    total: 4,
    people: [
      { userId: "mum", at: "2026-10-01T00:10:00.000Z" },
      { userId: "ann", at: "2026-10-01T00:11:00.000Z" },
    ],
  },
};

test("who read a message comes first and who it reached without being read follows, each named and with how many are left out", () => {
  expect(infoRefs(info)).toEqual(["ann", "mum", "wei"]);
  const sections = infoSections(
    info,
    new Map([
      ["mum", profile("mum", { name: "Mum" })],
      ["ann", profile("ann", { pushName: "Ann", phone: "+60 12-345 6789" })],
    ]),
    NOW,
  );
  expect(sections.read.map((row) => row.name)).toEqual(["Mum", "wei"]);
  expect(sections.readMore).toBe(3);
  // Mum read it, so she is not listed again as delivered.
  expect(sections.delivered.map((row) => row.name)).toEqual([
    "+60 12-345 6789 ~Ann",
  ]);
  expect(sections.deliveredMore).toBe(2);
  expect(sections.read[0]?.time).toMatch(/^\d{2}:\d{2}$|^\d+ \w+/u);
  const none = infoSections(
    {
      ...info,
      read: { total: 0, people: [] },
      delivered: { total: 0, people: [] },
    },
    new Map(),
    NOW,
  );
  expect([none.read, none.delivered]).toEqual([[], []]);
});

test("a message's info is read under the open connection and again when a change names the chat", async () => {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  const reads = withChatFeatures(fake);
  const key = chatKeyOf(1);
  reads.info.set(`${key}:m1`, info);
  const readModel = createReadModel(fake.native);
  const query = messageInfoQuery(readModel, whatsapp, key, "m1");
  const shown = harness.watch(query);
  expect(await harness.client().fetchQuery(query)).toEqual(info);
  reads.info.set(`${key}:m1`, { ...info, read: { total: 6, people: [] } });
  await applyChange(harness.client(), readModel, {
    ...whatsapp,
    chatKeys: [key],
    maxSequence: null,
  });
  expect(
    (shown.getCurrentResult().data as ReadMessageInfoResponse).read.total,
  ).toBe(6);
  // A message the chat lacks is unavailable, not an error.
  const lacking = messageInfoQuery(readModel, whatsapp, key, "none");
  expect(await harness.client().fetchQuery(lacking)).toMatchObject({
    kind: "unavailable",
    mine: false,
  });
});

test("the starred list pages newest first with its count, and the menu asks which of a message are starred", async () => {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  const reads = withChatFeatures(fake);
  const key = chatKeyOf(1);
  fake.timelines.set(key, [
    message(5),
    message(4),
    message(3),
    message(2),
    message(1),
  ]);
  for (const sequence of [5, 3, 1])
    reads.starred.add(`${key}:message-${String(sequence)}`);
  const readModel = createReadModel(fake.native);
  const list = harness.mount(starredQuery(readModel, whatsapp, key, 2));
  await readAll(list);
  const pages = (list.getCurrentResult().data?.pages ??
    []) as ReadStarredResponse[];
  expect(pages).toHaveLength(2);
  expect(starredEvents(pages).map((event) => event.messageId)).toEqual([
    "message-5",
    "message-3",
    "message-1",
  ]);
  expect(starredCount(pages)).toBe(3);
  expect(starredCount(undefined)).toBeNull();
  const stars = await harness
    .client()
    .fetchQuery(
      starsQuery(readModel, whatsapp, key, ["message-3", "message-4"]),
    );
  expect(stars).toEqual({ starred: ["message-3"] });
  // The row shows where the source takes stars or the chat has some.
  expect(showsStarred(true, 0)).toBe(true);
  expect(showsStarred(false, 3)).toBe(true);
  expect(showsStarred(false, 0)).toBe(false);
  expect(showsStarred(true, null)).toBe(false);
  expect(
    starredSenders(
      [
        message(1, { senderId: "wei" }),
        message(2, { senderId: "me" }),
        message(3, { senderId: "wei" }),
      ],
      "me",
    ),
  ).toEqual(["wei"]);
});

test("the settings row shows how many messages are starred and opens them", () => {
  useThemeKind("ios-glass");
  const opened: string[] = [];
  const tree = draw(StarredGroup, {
    count: 3,
    onOpen: () => opened.push("open"),
  });
  call(labelled(tree, "Starred messages, 3")[0]!, "onPress");
  expect(opened).toEqual(["open"]);
  expect(symbols(tree, "star")).toHaveLength(1);
});

const people = [
  { userId: "u1", name: "Mei", time: "08:30" },
  { userId: "u2", name: "Daniel", time: "08:41" },
];
const receipts = [
  { title: "Read by", rows: people, more: 2 },
  { title: "Delivered to", rows: [], more: 0 },
];

test("on iOS the receipts are the system's grouped form: a titled section for each list that has people, each a labelled row", () => {
  useThemeKind("ios");
  onIos();
  const tree = draw(MessageInfoForm, { sections: receipts });
  const [host] = nodes(tree, "SwiftHost");
  expect(host?.props.useViewportSizeMeasurement).toBe(true);
  expect(nodes(tree, "Form")).toHaveLength(1);
  // The list nobody is in, and nobody is left out of, is not drawn.
  const drawn = nodes(tree, "Section");
  expect(drawn.map((section) => section.props.title)).toEqual(["Read by"]);
  const rows = nodes(drawn[0], "LabeledContent");
  expect(rows.map((row) => row.props.label)).toEqual(["Mei", "Daniel"]);
  expect(rows.map((row) => text(row))).toEqual(["08:30", "08:41"]);
  // The people it leaves out are told under the list.
  expect(text(render(drawn[0]?.props.footer))).toBe("and 2 more");
  const without = draw(MessageInfoForm, {
    sections: [{ title: "Read by", rows: people, more: 0 }],
  });
  expect(nodes(without, "Section")[0]?.props.footer).toBeUndefined();
});

test("on Android the receipts are Material list items under a title for each list, the name and the time at its end", () => {
  useThemeKind("android");
  onAndroid();
  const tree = draw(MessageInfoForm, { sections: receipts });
  expect(nodes(tree, "ComposeHost")).toHaveLength(1);
  const [list] = nodes(tree, "LazyColumn");
  const titles = nodes(list, "ComposeText").filter(
    (word) =>
      (word.props.style as { typography?: string } | undefined)?.typography ===
      "titleSmall",
  );
  expect(titles.map((title) => text(title))).toEqual(["Read by"]);
  const items = nodes(list, "ListItem");
  expect(items).toHaveLength(3);
  expect(text(nodes(items[0], "ListItem.HeadlineContent")[0])).toBe("Mei");
  expect(text(nodes(items[0], "ListItem.TrailingContent")[0])).toBe("08:30");
  expect(text(nodes(items[1], "ListItem.HeadlineContent")[0])).toBe("Daniel");
  expect(text(nodes(items[2], "ListItem.SupportingContent")[0])).toBe(
    "and 2 more",
  );
  onIos();
});
