import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import { NO_FEATURES } from "./chat-features.support";
import { message } from "./read-model.support";
import {
  createElement,
  draw,
  nodes,
  pressable,
  pressedStyle,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import {
  fileRowOf,
  linkAddress,
  linkRowOf,
  videoLabel,
} from "../../../packages/client/messenger/src/features/chat-settings/gallery";
import { sourceFeaturesOf } from "../../../packages/client/messenger/src/features/chat-settings/features";
import { starredRowOf } from "../../../packages/client/messenger/src/features/chat-settings/starred";

// The chat settings' rows for what a source reports (M14) as native rows: the
// gallery's row and strip, the members, the Media, Links and Docs scopes and
// shelves, and the starred messages. The views are render-only.

const dir = "chat-settings/components";
const MediaView = await feature(`${dir}/MediaView.tsx`, "MediaView");
const MembersView = await feature(`${dir}/MembersView.tsx`, "MembersView");
const ThumbnailView = await feature(
  `${dir}/ThumbnailView.tsx`,
  "ThumbnailView",
);
const PagedRows = await feature(`${dir}/PagedRows.tsx`, "PagedRows");
const GalleryScopes = await feature(
  `${dir}/GalleryScopes.tsx`,
  "GalleryScopes",
);
const MediaGrid = await feature(`${dir}/MediaGrid.tsx`, "MediaGrid");
const StarredView = await feature(`${dir}/StarredView.tsx`, "StarredView");
const SettingsView = await feature(`${dir}/SourceViews.tsx`, "SettingsView");
const LeaveView = await feature(`${dir}/SourceViews.tsx`, "LeaveView");

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];
const call = (node: r<Node>, prop = "onPress") =>
  (node.props[prop] as () => void)();
const NOW = Date.parse(message(9).sentAt);

test("the gallery's row shows the chat's total under a strip of its newest photos, and opens the gallery", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const opened: string[] = [];
    const tree = draw(MediaView, {
      value: "248",
      strip: createElement("View", { testID: "strip" }),
      onOpen: () => opened.push("open"),
    });
    pressRow(tree, "Media, links and docs, 248");
    expect(opened).toEqual(["open"]);
    // The strip is a view the form hosts above the row, in the same section.
    expect(
      nodes(tree, "View").some(
        (node: r<Node>) => node.props.testID === "strip",
      ),
    ).toBe(true);
    const order = nodes(tree, "View").map((node) => node.props.testID);
    expect(order).toContain("strip");
    // A chat with links and files and no photos has the row and no strip.
    const bare = draw(MediaView, { value: "3", strip: null, onOpen: noop });
    expect(
      nodes(bare, "View").some(
        (node: r<Node>) => node.props.testID === "strip",
      ),
    ).toBe(false);
    expect(formRows(bare).map((row) => row.label)).toEqual([
      "Media, links and docs, 3",
    ]);
  }
});

function members(extra: r<Record<string, unknown>> = {}) {
  return draw(MembersView, {
    rows: [
      { userId: "mum", name: "Mum", role: "Admin", self: false },
      { userId: "account", name: "You", role: "Member", self: true },
    ],
    total: 8,
    canViewAll: true,
    more: null,
    onViewAll: noop,
    ...extra,
  });
}

test("each member is a native row with their name and role, and View all names how many there are", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const tree = members({ onViewAll: () => calls.push("all") });
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "Mum, Admin",
      "You, Member",
      "View all 8",
    ]);
    // A member is information: only View all takes a press.
    expect(rowOf(tree, "Mum, Admin").press).toBeUndefined();
    pressRow(tree, "View all 8");
    expect(calls).toEqual(["all"]);
    expect(said(tree)).toContain("Members");
    // Once everyone is listed there is nothing to open.
    expect(
      formRows(members({ canViewAll: false })).map((row) => row.label),
    ).toEqual(["Mum, Admin", "You, Member"]);
    // Until the group's size is read, the row does not name it.
    expect(
      formRows(members({ total: null })).map((row) => row.label),
    ).toContain("View all");
  }
});

test("an open list of members is read a page at a time: the last row asks on iOS as it scrolls into view, and a Show more row asks on Android", () => {
  const asked: string[] = [];
  const more = { loading: false, onLoad: () => asked.push("page") };
  useThemeKind("ios");
  const ios = members({ canViewAll: false, more });
  const appearing = nodes(ios, "SwiftButton").filter((button) =>
    ((button.props.modifiers ?? []) as { $type: string }[]).some(
      (modifier) => modifier.$type === "onAppear",
    ),
  );
  // Only the last row carries the page read, and there is no Show more row.
  expect(appearing).toHaveLength(0);
  const tree = draw(MembersView, {
    rows: [
      { userId: "a", name: "Ada", role: "Member", self: false },
      { userId: "b", name: "Ben", role: "Member", self: false },
    ],
    total: 40,
    canViewAll: false,
    more,
    onViewAll: noop,
  });
  expect(formRows(tree).map((row) => row.label)).toEqual([
    "Ada, Member",
    "Ben, Member",
  ]);
  const triggers = ((row) =>
    ((row.node.props.modifiers ?? []) as { eventListener?: () => void }[])
      .map((modifier) => modifier.eventListener)
      .filter((handler) => handler !== undefined))(rowOf(tree, "Ben, Member"));
  expect(triggers).toHaveLength(1);
  triggers[0]!();
  expect(asked).toEqual(["page"]);
  expect(
    (
      (rowOf(tree, "Ada, Member").node.props.modifiers ?? []) as {
        $type: string;
      }[]
    ).some((modifier) => modifier.$type === "onAppear"),
  ).toBe(false);
  // A page already on its way is not asked for again.
  const waiting = draw(MembersView, {
    rows: [{ userId: "a", name: "Ada", role: "Member", self: false }],
    total: 40,
    canViewAll: false,
    more: { loading: true, onLoad: () => asked.push("again") },
    onViewAll: noop,
  });
  expect(
    (
      (rowOf(waiting, "Ada, Member").node.props.modifiers ?? []) as {
        $type: string;
      }[]
    ).some((modifier) => modifier.$type === "onAppear"),
  ).toBe(false);
  useThemeKind("android");
  const android = draw(MembersView, {
    rows: [{ userId: "a", name: "Ada", role: "Member", self: false }],
    total: 40,
    canViewAll: false,
    more,
    onViewAll: noop,
  });
  expect(formRows(android).map((row) => row.label)).toEqual([
    "Ada, Member",
    "Show more members",
  ]);
  pressRow(android, "Show more members");
  expect(asked).toEqual(["page", "page"]);
  const loading = draw(MembersView, {
    rows: [],
    total: 40,
    canViewAll: false,
    more: { loading: true, onLoad: noop },
    onViewAll: noop,
  });
  expect(rowOf(loading, "Reading members…").disabled).toBe(true);
});

test("a photo's tile draws the picture, a video's names itself and a photo not yet read says Photo", () => {
  useThemeKind("ios");
  const image = {
    uri: "file:///a.png",
    attempt: 0,
    onLoad: noop,
    onError: noop,
  };
  const drawn = draw(ThumbnailView, { image, label: "Photo", size: 100 });
  expect(nodes(drawn, "Image")).toHaveLength(1);
  expect(styleOf(nodes(drawn, "Pressable")[0]!)).toMatchObject({
    width: 100,
    height: 100,
  });
  expect(nodes(drawn, "Pressable")[0]!.props.accessibilityLabel).toBe("Photo");
  const video = draw(ThumbnailView, {
    image: null,
    label: videoLabel(72_000),
    size: 100,
  });
  expect(nodes(video, "Image")).toHaveLength(0);
  expect(text(video)).toBe("Video 1:12");
  expect(videoLabel(null)).toBe("Video");
  const waiting = draw(ThumbnailView, {
    image: { uri: null, attempt: 0, onLoad: noop, onError: noop },
    label: "Photo",
    size: 100,
  });
  expect(nodes(waiting, "Image")).toHaveLength(0);
});

test("a tile in the strip fills its share of the row, square, and every tile answers a touch with the platform's press feedback", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const strip = draw(ThumbnailView, {
      image: null,
      label: "Photo",
      onPress: () => pressed.push("open"),
    });
    const [tile] = nodes(strip, "Pressable");
    expect(styleOf(tile!)).toMatchObject({ flex: 1, aspectRatio: 1 });
    expect(tile!.props.accessibilityRole).toBe("imagebutton");
    call(tile!);
    expect(pressed).toEqual(["open"]);
    // A tile that opens nothing yet is still a touch target with feedback, read as a picture.
    const still = draw(ThumbnailView, {
      image: null,
      label: "Photo",
      size: 90,
    });
    const [quiet] = nodes(still, "Pressable");
    expect(quiet!.props.accessibilityRole).toBe("image");
    expect(quiet!.props.disabled).not.toBe(true);
    if (kind === "ios") {
      // iOS dims the pressed tile.
      expect(styleOf(quiet!).opacity).toBeUndefined();
      expect(pressedStyle(quiet!)).toMatchObject({ opacity: 0.6 });
      expect(quiet!.props.android_ripple).toBeUndefined();
    } else {
      // Android draws a ripple inside the tile.
      expect(quiet!.props.android_ripple).toBeDefined();
      expect(styleOf(quiet!).overflow).toBe("hidden");
    }
  }
});

test("the Media shelf is a three-column grid of tiles, each of which can open its photo, and it reads the next page at the end", () => {
  useThemeKind("ios");
  const opened: string[] = [];
  const items = [message(9), message(8)].map((event) => ({
    event: { ...event, media: "h", mediaKind: "image" as const },
    links: [],
  }));
  const target = {
    connection: { network: "whatsapp", connectionId: "c", generation: "g" },
  };
  const ends: string[] = [];
  const grid = draw(MediaGrid, {
    target,
    items,
    onEnd: () => ends.push("page"),
    onOpen: (item: r<{ event: { messageId: string } }>) =>
      opened.push(item.event.messageId),
  });
  const [list] = nodes(grid, "FlashList");
  expect(list!.props.numColumns).toBe(3);
  expect(list!.props.data).toBe(items);
  // A cell is a padded view around the photo's tile: the tile is read from the source when it draws.
  const tile = (props: r<Record<string, unknown>>, index: number) =>
    (
      (props.renderItem as (arg: unknown) => Node)({
        item: items[index],
        index,
      }).props.children as Node
    ).props;
  const first = tile(list!.props, 0);
  expect(first.size).toBeCloseTo((390 - 2 * 2) / 3 - 2, 5);
  expect(first.event).toBe(items[0]!.event);
  (first.onPress as () => void)();
  expect(opened).toEqual(["message-9"]);
  call(list!, "onEndReached");
  expect(ends).toEqual(["page"]);
  // A shelf nothing opens a viewer for still draws every tile pressable.
  const inert = draw(MediaGrid, { target, items, onEnd: null });
  const [inertList] = nodes(inert, "FlashList");
  expect(inertList!.props.onEndReached).toBeUndefined();
  expect(tile(inertList!.props, 0).onPress).toBeUndefined();
});

function shelf(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(PagedRows, {
    state: "ready",
    texts: { reading: "Reading…", failed: "Couldn't read.", empty: "Nothing." },
    onRetry: () => calls.push("retry"),
    rows: [],
    more: null,
    onOpenLink: (url: string) => calls.push(url),
    ...extra,
  });
  return { calls, tree };
}

test("a link row opens its first link, shows the message's words and its day, and a row without a link is words with nothing to open", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const withLink = linkRowOf(
      {
        event: message(9, { text: "Menu: https://example.com/menu" }),
        links: ["https://example.com/menu"],
      },
      NOW,
    );
    const edited = linkRowOf(
      { event: message(10, { text: "edited" }), links: [] },
      NOW,
    );
    const { calls, tree } = shelf({ rows: [withLink, edited] });
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "https://example.com/menu, Today",
      "edited, Today",
    ]);
    pressRow(tree, "https://example.com/menu, Today");
    expect(calls).toEqual(["https://example.com/menu"]);
    expect(said(tree)).toContain("Menu: https://example.com/menu · Today");
    expect(rowOf(tree, "edited, Today").press).toBeUndefined();
  }
});

test("a file row names the file with its size and day, and is information that opens nothing", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const file = fileRowOf(
      {
        event: message(9, {
          media: "h",
          mediaKind: "file",
          mediaName: "notes.txt",
          mediaSize: 2048,
        }),
        links: [],
      },
      NOW,
    );
    const { tree } = shelf({ rows: [file] });
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "notes.txt, 2 KB, Today",
    ]);
    expect(said(tree)).toContain("2 KB · Today");
    expect(rowOf(tree, "notes.txt, 2 KB, Today").press).toBeUndefined();
  }
});

test("a list that is reading, failed or empty says so in place of rows, and a failed one can try again", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const reading = shelf({ state: "pending" });
    expect(formRows(reading.tree).map((row) => row.label)).toEqual([
      "Reading…",
    ]);
    expect(
      nodes(reading.tree, kind === "ios" ? "ProgressView" : "CircularProgress"),
    ).toHaveLength(1);
    const failed = shelf({ state: "failed" });
    expect(formRows(failed.tree).map((row) => row.label)).toEqual([
      "Couldn't read.",
      "Try again",
    ]);
    pressRow(failed.tree, "Try again");
    expect(failed.calls).toEqual(["retry"]);
    expect(
      formRows(shelf({ state: "empty" }).tree).map((row) => row.label),
    ).toEqual(["Nothing."]);
  }
});

test("a long list is read a page at a time: the last row asks on iOS, and a Show more row asks on Android", () => {
  const rows = [9, 8].map((sequence) =>
    starredRowOf(
      message(sequence, { text: `Message ${String(sequence)}` }),
      null,
      NOW,
    ),
  );
  const asked: string[] = [];
  const more = { loading: false, onLoad: () => asked.push("page") };
  useThemeKind("ios");
  const ios = shelf({ rows, more }).tree;
  expect(formRows(ios).map((row) => row.label)).toEqual([
    "Message 9, Today",
    "Message 8, Today",
  ]);
  const last = rowOf(ios, "Message 8, Today");
  ((last.node.props.modifiers ?? []) as { eventListener?: () => void }[])
    .find((modifier) => modifier.eventListener !== undefined)
    ?.eventListener?.();
  expect(asked).toEqual(["page"]);
  useThemeKind("android");
  const android = shelf({ rows, more }).tree;
  expect(formRows(android).map((row) => row.label)).toEqual([
    "Message 9, Today",
    "Message 8, Today",
    "Show more",
  ]);
  pressRow(android, "Show more");
  expect(asked).toEqual(["page", "page"]);
  expect(
    rowOf(
      shelf({ rows, more: { loading: true, onLoad: noop } }).tree,
      "Reading…",
    ).disabled,
  ).toBe(true);
});

test("the settings row shows how many messages are starred and opens them", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const opened: string[] = [];
    const tree = draw(StarredView, {
      count: 3,
      onOpen: () => opened.push("open"),
    });
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "Starred messages, 3",
    ]);
    pressRow(tree, "Starred messages, 3");
    expect(opened).toEqual(["open"]);
    expect(symbols(tree, "star")).toHaveLength(1);
  }
});

test("a starred message is a row with its words, who sent it in a group, and its day; a long one shows its start", () => {
  useThemeKind("ios");
  const row = starredRowOf(message(9, { text: "Bring the cake" }), "Mum", NOW);
  expect(row).toMatchObject({
    title: "Bring the cake",
    subtitle: "Mum · Today",
    label: "Mum, Bring the cake, Today",
    link: undefined,
  });
  const direct = starredRowOf(message(9, { text: "See you at 7" }), null, NOW);
  expect(direct.subtitle).toBe("Today");
  expect(direct.label).toBe("See you at 7, Today");
  const long = starredRowOf(
    message(9, { text: "word ".repeat(200) }),
    null,
    NOW,
  );
  expect(long.title.length).toBeLessThanOrEqual(281);
  expect(long.title.endsWith("…")).toBe(true);
  const { tree } = shelf({ rows: [row] });
  expect(said(tree)).toContain("Bring the cake");
  expect(said(tree)).toContain("Mum · Today");
});

test("the gallery's scope is the native segmented control: Media, Links and Docs each with its count, and a tap picks one", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const picked: string[] = [];
    const tree = draw(GalleryScopes, {
      tab: "links",
      counts: { media: 248, links: 12, docs: 3 },
      onSelect: (tab: string) => picked.push(tab),
    });
    const options = nodes(tree, "Pressable").filter(
      (node) => node.props.accessibilityRole === "radio",
    );
    expect(options.map((node) => node.props.accessibilityLabel)).toEqual([
      "Media 248",
      "Links 12",
      "Docs 3",
    ]);
    expect(
      options.map(
        (node) =>
          (node.props.accessibilityState as { checked: boolean }).checked,
      ),
    ).toEqual([false, true, false]);
    call(pressable(tree, "Docs 3"));
    call(pressable(tree, "Media 248"));
    expect(picked).toEqual(["docs", "media"]);
    // Before the first read each shelf is named without a count.
    const unread = draw(GalleryScopes, {
      tab: "media",
      counts: null,
      onSelect: noop,
    });
    expect(
      nodes(unread, "Pressable")
        .filter((node) => node.props.accessibilityRole === "radio")
        .map((node) => node.props.accessibilityLabel),
    ).toEqual(["Media", "Links", "Docs"]);
  }
});

test("a link without a scheme gets one before it opens, and a full address is left as it is", () => {
  expect(linkAddress("www.example.com/menu")).toBe(
    "https://www.example.com/menu",
  );
  expect(linkAddress("https://example.com")).toBe("https://example.com");
});

test("a group the source reports in full shows its settings, invite link and Exit, and never Report", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const features = sourceFeaturesOf(
      {
        ...NO_FEATURES,
        description: "Sunday lunch plans",
        disappearing: { timerMs: 604_800_000, options: [] },
        encryption: "end_to_end",
        permissions: { role: "member", editInfo: "admins", send: "members" },
        invite: true,
        leave: true,
      },
      { invite: () => calls.push("invite"), exit: () => Promise.resolve() },
    );
    const settings = draw(SettingsView, { features });
    // Disappearing messages and encryption are in Privacy & Security.
    expect(formRows(settings).map((row) => row.label)).toEqual([
      "Group permissions, Only admins can edit this group's info.",
      "Invite via link",
    ]);
    pressRow(settings, "Invite via link");
    const leave = draw(LeaveView, {
      features,
      network: "whatsapp",
      exit: "idle",
      report: "idle",
      status: "",
      onAsk: (action: string) => calls.push(`ask ${action}`),
    });
    pressRow(leave, "Exit group");
    expect(calls).toEqual(["invite", "ask exit"]);
    expect(formRows(leave).map((row) => row.label)).toEqual(["Exit group"]);
  }
});

test("a direct chat or a source that reports nothing has no setting and no exit", () => {
  useThemeKind("ios");
  const none = sourceFeaturesOf(NO_FEATURES, {
    invite: noop,
    exit: () => Promise.resolve(),
  });
  expect(Object.keys(none)).toEqual([]);
  // Without the invite link a member still sees who may change the group, and Exit.
  const member = sourceFeaturesOf(
    {
      ...NO_FEATURES,
      leave: true,
      encryption: "end_to_end",
      permissions: { role: "member", editInfo: "members", send: "members" },
    },
    { invite: noop, exit: () => Promise.resolve() },
  );
  expect(
    formRows(draw(SettingsView, { features: member })).map((row) => row.label),
  ).toEqual(["Group permissions, Every member can edit this group's info."]);
  expect(typeof member.exit).toBe("function");
  expect(member.invite).toBeUndefined();
});
