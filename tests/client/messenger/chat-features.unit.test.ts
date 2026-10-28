import { afterEach, expect, test } from "bun:test";
import type { ReadChatFeaturesResponse } from "@common/contracts/native/chat-features";
import type { ReadGalleryResponse } from "@common/contracts/native/gallery";
import type { ReadMembersResponse } from "@common/contracts/native/members";
import type { Profile } from "@common/contracts/native/read-model";
import { sourceFeaturesOf } from "../../../packages/client/messenger/src/features/chat-settings/features";
import {
  fileRowOf,
  galleryCounts,
  galleryTotal,
  shelfOf,
  tabTitle,
} from "../../../packages/client/messenger/src/features/chat-settings/gallery";
import {
  memberRefs,
  memberRows,
  memberTotal,
} from "../../../packages/client/messenger/src/features/chat-settings/members";
import {
  hasLeaveOptions,
  hasSettings,
} from "../../../packages/client/messenger/src/features/chat-settings/source-features";
import { applyChange } from "../../../packages/client/messenger/src/native/changes";
import {
  chatFeaturesQuery,
  galleryQuery,
  membersQuery,
} from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { queryHarness, readAll } from "./query.support";
import { NO_FEATURES, withChatFeatures } from "./chat-features.support";
import {
  FakeDevice,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";

// What a chat's source lets the person do in chat settings (M14): the group's
// description, timer, permissions, invite and leave, the gallery's shelves and
// the members, each as the runtime reports them, and a row only for what it reports.

const harness = queryHarness();
afterEach(() => harness.reset());

const noop = () => undefined;
const actions = { invite: noop, exit: () => Promise.resolve() };

const admin: ReadChatFeaturesResponse = {
  description: "Sunday lunch plans",
  disappearing: { timerMs: 604_800_000, options: [86_400_000, 604_800_000] },
  encryption: "end_to_end",
  permissions: { role: "admin", editInfo: "admins", send: "members" },
  invite: true,
  leave: true,
  report: false,
  reactions: { allowed: [] },
  deleteForMe: false,
  star: false,
  messageInfo: true,
};

/** What the Disappearing messages row says of a timer. */
const timer = (timerMs: number) =>
  sourceFeaturesOf(
    { ...NO_FEATURES, disappearing: { timerMs, options: [] } },
    actions,
  ).disappearing;

/** What the Group permissions row says. */
const permissions = (
  role: "admin" | "member",
  editInfo: "admins" | "members",
  send: "admins" | "members",
) =>
  sourceFeaturesOf(
    { ...NO_FEATURES, permissions: { role, editInfo, send } },
    actions,
  ).permissions;

test("the timer reads the way the sources say it", () => {
  expect(timer(0)).toBe("Off");
  expect(timer(86_400_000)).toBe("24 hours");
  expect(timer(604_800_000)).toBe("7 days");
  expect(timer(7_776_000_000)).toBe("90 days");
  expect(timer(3 * 3_600_000)).toBe("3 hours");
  expect(timer(3_600_000)).toBe("1 hour");
  expect(timer(90_000)).toBe("2 minutes");
});

test("the permissions say who edits the group, who sends, and what the person is", () => {
  expect(permissions("member", "admins", "admins")).toBe(
    "Only admins can edit this group's info. Only admins can send messages.",
  );
  expect(permissions("admin", "members", "members")).toBe(
    "Every member can edit this group's info. You are an admin.",
  );
});

test("an admin's group shows every option the source reported, and Report is never one of them", () => {
  const features = sourceFeaturesOf(admin, actions);
  expect(features.description).toBe("Sunday lunch plans");
  expect(features.disappearing).toBe("7 days");
  expect(features.encryption).toBe("Messages are end-to-end encrypted");
  expect(features.permissions).toBe(
    "Only admins can edit this group's info. You are an admin.",
  );
  expect(features.invite).toBe(actions.invite);
  expect(features.exit).toBe(actions.exit);
  expect(features.report).toBeUndefined();
  expect(hasSettings(features)).toBe(true);
  expect(hasLeaveOptions(features)).toBe(true);
});

test("a source that reports nothing leaves every option out", () => {
  const features = sourceFeaturesOf(NO_FEATURES, actions);
  expect(features).toEqual({});
  expect(hasSettings(features)).toBe(false);
  expect(hasLeaveOptions(features)).toBe(false);
  // Only what is reported shows: a member without the invite link still sees the rest.
  const member = sourceFeaturesOf({ ...admin, invite: false }, actions);
  expect(member.invite).toBeUndefined();
  expect(member.exit).toBe(actions.exit);
  // A direct chat has a timer and encryption and no group options.
  const direct = sourceFeaturesOf(
    {
      ...NO_FEATURES,
      disappearing: { timerMs: 0, options: [86_400_000] },
      encryption: "end_to_end",
    },
    actions,
  );
  expect(direct).toEqual({
    disappearing: "Off",
    encryption: "Messages are end-to-end encrypted",
  });
});

const whatsapp = connection("whatsapp");
const chat = { accountId: "account", conversationId: "club@g.us" };

function setup() {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  const reads = withChatFeatures(fake);
  reads.features.set("whatsapp:account:club@g.us", admin);
  return { fake, reads, readModel: createReadModel(fake.native) };
}

test("a chat's features are read once, under the open connection, and again when a change names the chat", async () => {
  const { fake, reads, readModel } = setup();
  const key = chatKeyOf(1);
  const query = chatFeaturesQuery(readModel, whatsapp, key, chat);
  const shown = harness.watch(query);
  expect(await harness.client().fetchQuery(query)).toEqual(admin);
  expect(await harness.client().fetchQuery(query)).toEqual(admin);
  expect(fake.callsFor("readChatFeatures")).toEqual([
    {
      network: "whatsapp",
      method: "readChatFeatures",
      request: { ...whatsapp, ...chat },
    },
  ]);
  // The group's timer changes at the source.
  reads.features.set("whatsapp:account:club@g.us", {
    ...admin,
    disappearing: { timerMs: 0, options: [] },
  });
  await applyChange(harness.client(), readModel, {
    ...whatsapp,
    chatKeys: [key],
    maxSequence: null,
  });
  expect(shown.getCurrentResult().data).toMatchObject({
    disappearing: { timerMs: 0 },
  });
  // A chat the runtime holds nothing for reports nothing.
  const other = chatFeaturesQuery(readModel, whatsapp, chatKeyOf(2), {
    accountId: "account",
    conversationId: "none@g.us",
  });
  expect(await harness.client().fetchQuery(other)).toEqual(NO_FEATURES);
});

function addMedia(fake: wr<FakeDevice>, key: string) {
  fake.timelines.set(key, [
    message(8, { text: "Menu: https://example.com/menu" }),
    message(7, {
      media: "h7",
      mediaKind: "file",
      mediaName: "notes.txt",
      mediaSize: 2048,
      text: "",
    }),
    message(6, {
      media: "h6",
      mediaKind: "video",
      mediaDurationMs: 12_000,
      text: "",
    }),
    message(5, { text: "no links" }),
    message(4, { media: "h4", mediaKind: "image", text: "lunch" }),
    message(3, { media: "h3", mediaKind: "voice", text: "" }),
    message(2, { media: "h2", mediaKind: "image", text: "" }),
    message(1, { media: "h1", mediaKind: "image", text: "" }),
  ]);
}

test("the gallery pages one shelf and carries the size of all three on every page", async () => {
  const { fake, readModel } = setup();
  const key = chatKeyOf(1);
  addMedia(fake, key);
  const media = harness.mount(
    galleryQuery(readModel, whatsapp, key, "media", 2),
  );
  await readAll(media);
  const pages = (media.getCurrentResult().data?.pages ??
    []) as ReadGalleryResponse[];
  expect(pages).toHaveLength(2);
  const read = {
    state: "ready",
    placeholder: false,
    failed: false,
    pages,
  } as const;
  expect(shelfOf(read).items.map((item) => item.event.sequence)).toEqual([
    "6",
    "4",
    "2",
    "1",
  ]);
  expect(galleryCounts(pages)).toEqual({ media: 4, links: 1, docs: 1 });
  expect(galleryTotal({ media: 4, links: 1, docs: 1 })).toBe(6);
  expect(tabTitle("media", { media: 4, links: 1, docs: 1 })).toBe("Media 4");
  expect(tabTitle("docs", null)).toBe("Docs");

  const links = harness.mount(
    galleryQuery(readModel, whatsapp, key, "links", 10),
  );
  await readAll(links);
  const first = (
    (links.getCurrentResult().data?.pages ?? []) as ReadGalleryResponse[]
  )[0];
  expect(first?.items[0]?.links).toEqual(["https://example.com/menu"]);
  const docs = harness.mount(
    galleryQuery(readModel, whatsapp, key, "docs", 10),
  );
  await readAll(docs);
  const file = (docs.getCurrentResult().data?.pages as ReadGalleryResponse[])[0]
    ?.items[0];
  const now = Date.parse(message(1).sentAt);
  // A file's row is its name, then its size when the source said it, then its day.
  const rowOf = (item: Parameters<typeof fileRowOf>[0]) => fileRowOf(item, now);
  expect(file === undefined ? "" : rowOf(file).title).toBe("notes.txt");
  expect(file === undefined ? "" : rowOf(file).subtitle).toStartWith("2 KB · ");
  const sized = (mediaSize: number) =>
    rowOf({ event: message(1, { mediaSize }), links: [] }).subtitle;
  expect(sized(512)).toStartWith("512 B · ");
  expect(sized(3.4 * 1024 * 1024)).toStartWith("3.4 MB · ");
  const unnamed = rowOf({ event: message(1), links: [] });
  expect(unnamed.title).toBe("File");
  expect(unnamed.subtitle).not.toMatch(/ B|KB|MB/u);
});

test("a change naming the chat reads a shown shelf's chat features but not its pages", async () => {
  const { fake, readModel } = setup();
  const key = chatKeyOf(1);
  addMedia(fake, key);
  const shelf = harness.mount(
    galleryQuery(readModel, whatsapp, key, "media", 10),
  );
  await readAll(shelf);
  const reads = fake.callsFor("readGallery").length;
  await applyChange(harness.client(), readModel, {
    ...whatsapp,
    chatKeys: [key],
    maxSequence: null,
  });
  // Marked stale for the next time a screen shows it, not read page by page now.
  expect(fake.callsFor("readGallery")).toHaveLength(reads);
});

const people: GroupMemberRows = [
  { userId: "mum", self: false, admin: true },
  { userId: "account", self: true, admin: true },
  { userId: "wei", self: false, admin: false },
  { userId: "stranger-0000000001", self: false, admin: false },
];
type GroupMemberRows = ReadMembersResponse["members"];

test("members page by offset, are named the way the app names people and keep the runtime's order", async () => {
  const { reads, readModel } = setup();
  const key = chatKeyOf(1);
  reads.members.set(key, people);
  const members = harness.mount(membersQuery(readModel, whatsapp, key));
  await readAll(members);
  const pages = (members.getCurrentResult().data?.pages ??
    []) as ReadMembersResponse[];
  expect(pages).toHaveLength(1);
  expect(memberTotal(pages)).toBe(4);
  expect(memberTotal(undefined)).toBeNull();
  // The linked account has no name to read.
  expect(memberRefs(pages)).toEqual(["mum", "stranger-0000000001", "wei"]);
  const profiles = new Map<string, Profile>([
    [
      "mum",
      {
        userId: "mum",
        name: "Mum",
        businessName: null,
        pushName: null,
        phone: null,
        avatar: null,
      },
    ],
    [
      "wei",
      {
        userId: "wei",
        name: null,
        businessName: null,
        pushName: "Wei Jie",
        phone: "+60 12-345 6789",
        avatar: null,
      },
    ],
  ]);
  expect(memberRows(pages, profiles)).toEqual([
    { userId: "mum", name: "Mum", role: "Admin", self: false, avatar: null },
    {
      userId: "account",
      name: "You",
      role: "Admin",
      self: true,
      avatar: null,
    },
    {
      userId: "wei",
      name: "+60 12-345 6789 ~Wei Jie",
      role: "Member",
      self: false,
      avatar: null,
    },
    {
      userId: "stranger-0000000001",
      name: "stra…0001",
      role: "Member",
      self: false,
      avatar: null,
    },
  ]);
});
