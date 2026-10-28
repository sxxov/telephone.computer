import { expect, test } from "bun:test";
import "./ui.support";
import {
  buttonOff,
  formRows,
  pressButton,
  placeholderLabels,
  pressRow,
  rowOf,
  said,
} from "./space-native.support";
import { segmentedControl } from "./ui-native.support";
import { feature } from "./chats.support";
import { NO_FEATURES } from "./chat-features.support";
import { photoOf } from "./chat-photo.support";
import { message } from "./read-model.support";
import {
  createElement,
  draw,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import {
  fileRowOf,
  keyOf,
  linkAddress,
  linkRowOf,
  videoLabel,
} from "../../../packages/client/messenger/src/features/chat-settings/gallery";
import { sourceFeaturesOf } from "../../../packages/client/messenger/src/features/chat-settings/features";
import { textRowContent } from "../../../packages/client/messenger/src/features/chat-settings/rows";
import { starredRowOf } from "../../../packages/client/messenger/src/features/chat-settings/starred";

// The chat settings' rows for what a source reports (M14) as native rows: the
// gallery's row and strip, the members, the Media, Links and Docs scopes and
// shelves, and the starred messages. The views are render-only. The lists are
// the kit's paged section, its media tile, strip and grid and its segmented
// control, drawn the way the chat settings and the gallery give them props.

const dir = "chat-settings/components";
const MediaView = await feature(`${dir}/MediaView.tsx`, "MediaView");
const MembersView = await feature(`${dir}/MembersView.tsx`, "MembersView");
const Thumbnail = await feature(`${dir}/Thumbnail.tsx`, "Thumbnail");
const GalleryScopes = await feature(
  `${dir}/GalleryScopes.tsx`,
  "GalleryScopes",
);
const StarredView = await feature(`${dir}/StarredView.tsx`, "StarredView");
const SettingsView = await feature(`${dir}/SourceViews.tsx`, "SettingsView");
const LeaveView = await feature(`${dir}/SourceViews.tsx`, "LeaveView");
const PagedSection = await load("lists/PagedSection.tsx", "PagedSection");
const MediaTile = await load("domain/gallery/MediaTile.tsx", "MediaTile");
const MediaGrid = await load("domain/gallery/MediaGrid.tsx", "MediaGrid");

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];
const call = (node: r<Node>, prop = "onPress") =>
  (node.props[prop] as () => void)();
const NOW = Date.parse(message(9).sentAt);
/** The platform's own wait, which a row that reads shows at its end. */
const spinner = (kind: ThemeKind) =>
  kind === "ios" ? "ProgressView" : "LoadingIndicator";
const CONNECTION = { network: "whatsapp", connectionId: "c", generation: "g" };

/** The row the page-reading appearance is wired to on iOS: its listeners, in order. */
function onAppearOf(tree: unknown, label: string): (() => void)[] {
  return modifiersOf(rowOf(tree, label).node)
    .filter((modifier) => modifier.$type === "onAppear")
    .map((modifier) => modifier.eventListener as () => void);
}

test("the gallery's row shows the chat's total under a strip of its newest photos, and opens the gallery", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const host = kind === "ios" ? "SwiftRNHostView" : "ComposeRNHostView";
    const opened: string[] = [];
    const tree = draw(MediaView, {
      value: "248",
      tiles: [
        createElement("View", { key: "a", testID: "tile-a" }),
        createElement("View", { key: "b", testID: "tile-b" }),
      ],
      onOpen: () => opened.push("open"),
    });
    pressRow(tree, "Media, links and docs, 248");
    expect(opened).toEqual(["open"]);
    // The strip is a view the form hosts, in the same section as the row, with every tile it was given.
    const ids = (value: unknown) =>
      nodes(value, "View")
        .map((node) => node.props.testID)
        .filter((id) => id !== undefined);
    const strips = nodes(tree, host).filter((view) => ids(view).length > 0);
    expect(strips).toHaveLength(1);
    expect(ids(strips)).toEqual(["tile-a", "tile-b"]);
    // A chat with links and files and no photos has the row and no strip.
    const bare = draw(MediaView, { value: "3", tiles: [], onOpen: noop });
    expect(ids(bare)).toEqual([]);
    expect(formRows(bare).map((row) => row.label)).toEqual([
      "Media, links and docs, 3",
    ]);
  }
});

const MEMBERS = [
  { userId: "mum", name: "Mum", role: "Admin", self: false, avatar: null },
  {
    userId: "account",
    name: "You",
    role: "Member",
    self: true,
    avatar: null,
  },
];

/** A members read as `usePagedRead` gives it: what the section hands the view. */
function read(extra: r<Record<string, unknown>> = {}) {
  return {
    items: MEMBERS,
    state: "ready",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: noop,
    retry: noop,
    ...extra,
  };
}

function members(
  extra: r<Record<string, unknown>> = {},
  readExtra: r<Record<string, unknown>> = {},
) {
  return draw(MembersView, {
    read: read(readExtra),
    total: 8,
    canViewAll: true,
    onViewAll: noop,
    remember: "chat.members.test",
    connection: null,
    selfName: "Test Person",
    ...extra,
  });
}

test("a member draws the photo the phone holds, as the chat list does, and the monogram only when none is held; the signed-in person's row is their own avatar, not the pronoun's initial", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const withPhoto = [
      { ...MEMBERS[0], name: "Aisha Rahman", avatar: "photo-aisha" },
      MEMBERS[1],
    ];
    const tree = members({}, { items: withPhoto });
    // Aisha's photo, read through the same media lookup as the chat list's avatar.
    expect(nodes(tree, "Image").map((image) => image.props.source)).toEqual([
      { uri: photoOf("photo-aisha") },
    ]);
    // No photo held: the monogram of the name; "You" shows the account's own initials ("TP"), never "Y".
    const bare = members({}, {});
    const letters = nodes(bare, "Text").map((node) => text(node));
    expect(letters).toContain("TP");
    expect(letters).not.toContain("Y");
  }
});

test("a failed read being asked again keeps its row, its glyph and its Try again on screen, and a press waits for the answer", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const failed = members({}, { items: [], state: "failed", failed: true });
    expect(said(failed)).toContain("Could not read members.");
    // The kit's status glyph leads the row, in the container the rows' own glyphs sit in.
    expect(symbols(failed, "warning")).toHaveLength(1);
    expect(buttonOff(failed, "Try again")).toBe(false);
    const asked: string[] = [];
    const again = members(
      {},
      {
        items: [],
        state: "failed",
        failed: true,
        retrying: true,
        retry: () => asked.push("retry"),
      },
    );
    expect(said(again)).toContain("Could not read members.");
    // Waiting is the button's busy state (the spinner comes up by the loader's rule), not "cannot": it is not disabled,
    // and a press while the retry is in flight asks nothing again.
    expect(buttonOff(again, "Try again")).toBe(false);
    pressButton(again, "Try again");
    expect(asked).toEqual([]);
  }
});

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

test("an open list of members says when it is reading, could not be read and can be tried again, or is empty", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const reading = members({}, { items: [], state: "pending" });
    // The rows' places are held by placeholder rows of the member's shape, not a sentence on a row (C146).
    expect(placeholderLabels(reading)).toContain("Loading members");
    expect(said(reading)).not.toContain("Reading members…");
    const retried: string[] = [];
    const failed = members(
      {},
      {
        items: [],
        state: "failed",
        failed: true,
        retry: () => retried.push("retry"),
      },
    );
    expect(said(failed)).toContain("Could not read members.");
    const again =
      kind === "ios"
        ? nodes(failed, "SwiftButton").find((node) =>
            text(node).includes("Try again"),
          )!
        : nodes(failed, "ButtonView").find(
            (node) => node.props.label === "Try again",
          )!;
    call(again, kind === "ios" ? "onPress" : "onButtonPress");
    expect(retried).toEqual(["retry"]);
    expect(said(members({}, { items: [], state: "empty" }))).toContain(
      "No members yet.",
    );
  }
});

test("an open list of members is read a page at a time: the last row asks on iOS as it scrolls into view, and a Show more row asks on Android", () => {
  const asked: string[] = [];
  const more = { hasMore: true, loadMore: () => asked.push("page") };
  useThemeKind("ios");
  const ios = members({ canViewAll: false }, more);
  expect(formRows(ios).map((row) => row.label)).toEqual([
    "Mum, Admin",
    "You, Member",
  ]);
  // Only the last row carries the page read, and there is no Show more row.
  expect(onAppearOf(ios, "Mum, Admin")).toHaveLength(0);
  const triggers = onAppearOf(ios, "You, Member");
  expect(triggers).toHaveLength(1);
  triggers[0]!();
  expect(asked).toEqual(["page"]);
  expect(said(ios)).not.toContain("Show more");
  // A page already on its way is not asked for again, and says so.
  const waiting = members(
    { canViewAll: false },
    { ...more, loadingMore: true },
  );
  expect(onAppearOf(waiting, "You, Member")).toHaveLength(0);
  expect(said(waiting)).toContain("Reading members…");
  // A list that is all in has no page to ask for.
  expect(
    onAppearOf(members({ canViewAll: false }), "You, Member"),
  ).toHaveLength(0);
  useThemeKind("android");
  const android = members({ canViewAll: false }, more);
  expect(formRows(android).map((row) => row.label)).toEqual([
    "Mum, Admin",
    "You, Member",
    "Show more members",
  ]);
  pressRow(android, "Show more members");
  expect(asked).toEqual(["page", "page"]);
  const coming = members({ canViewAll: false }, { ...more, loadingMore: true });
  expect(rowOf(coming, "Show more members").disabled).toBe(true);
  expect(
    formRows(members({ canViewAll: false })).map((row) => row.label),
  ).toEqual(["Mum, Admin", "You, Member"]);
});

test("a photo's tile draws the picture, a video's names itself and a photo not yet read says Photo", () => {
  useThemeKind("ios");
  const photo = {
    uri: "file:///a.png",
    attempt: 0,
    onLoad: noop,
    onError: noop,
  };
  const drawn = draw(MediaTile, { label: "Photo", photo });
  expect(nodes(drawn, "Image")).toHaveLength(1);
  expect(nodes(drawn, "Image")[0]!.props.source).toEqual({ uri: photo.uri });
  expect(
    nodes(drawn, "View").some(
      (node) => node.props.accessibilityLabel === "Photo",
    ),
  ).toBe(true);
  // A video has no picture: the tile the gallery draws for it names itself.
  const video = draw(Thumbnail, {
    connection: CONNECTION,
    event: message(9, {
      media: "h",
      mediaKind: "video",
      mediaDurationMs: 72_000,
    }),
  });
  expect(nodes(video, "Image")).toHaveLength(0);
  expect(text(video)).toBe("Video 1:12");
  expect(videoLabel(72_000)).toBe("Video 1:12");
  expect(videoLabel(null)).toBe("Video");
  expect(
    text(
      draw(Thumbnail, {
        connection: CONNECTION,
        event: message(9, { media: "h", mediaKind: "video" }),
      }),
    ),
  ).toBe("Video");
  const waiting = draw(MediaTile, { label: "Photo" });
  expect(nodes(waiting, "Image")).toHaveLength(0);
  expect(
    nodes(waiting, "View").some(
      (node) => node.props.accessibilityLabel === "Photo",
    ),
  ).toBe(true);
});

test("a tile that opens something is a button with its label, and one that opens nothing is a picture and no button", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const strip = draw(Thumbnail, {
      connection: CONNECTION,
      event: message(9, { media: "h", mediaKind: "video" }),
      onPress: () => pressed.push("open"),
    });
    const [tile] = nodes(strip, "Pressable");
    expect(nodes(strip, "Pressable")).toHaveLength(1);
    expect(tile!.props.accessibilityLabel).toBe("Video");
    call(tile!);
    expect(pressed).toEqual(["open"]);
    // The tile is square, whatever its slot is.
    const [face] = nodes(strip, "View").filter(
      (node) => styleOf(node).aspectRatio !== undefined,
    );
    expect(styleOf(face!)).toMatchObject({ aspectRatio: 1 });
    // A tile that opens nothing yet is read as a picture.
    const still = draw(Thumbnail, {
      connection: CONNECTION,
      event: message(9, { media: "h", mediaKind: "video" }),
    });
    expect(nodes(still, "Pressable")).toHaveLength(0);
    expect(
      nodes(still, "View").find(
        (node) => node.props.accessibilityRole === "image",
      ),
    ).toBeDefined();
  }
});

test("the Media shelf is a three-column grid of tiles, each of which can open its photo, and it reads the next page at the end", () => {
  useThemeKind("ios");
  const opened: string[] = [];
  const items = [message(9), message(8)].map((event) => ({
    event: { ...event, media: "h", mediaKind: "video" as const },
    links: [],
  }));
  const ends: string[] = [];
  /** The grid as the gallery draws it: a thumbnail of each item that opens it. */
  const grid = (onEnd?: () => void) =>
    draw(MediaGrid, {
      items,
      keyOf,
      tile: (item: r<(typeof items)[number]>) =>
        createElement(Thumbnail, {
          connection: CONNECTION,
          event: item.event,
          onPress: () => opened.push(item.event.messageId),
        }),
      ...(onEnd === undefined ? {} : { onEnd }),
    });
  const [list] = nodes(
    grid(() => ends.push("page")),
    "FlashList",
  );
  expect(list!.props.numColumns).toBe(3);
  expect(list!.props.data).toBe(items);
  expect(
    (list!.props.keyExtractor as (item: unknown) => string)(items[0]),
  ).toBe("message-9:");
  // A cell is a view around the photo's tile: the tile is read from the source when it draws.
  const cell = (props: r<Record<string, unknown>>, index: number) =>
    (props.renderItem as (arg: unknown) => Node)({
      item: items[index],
      index,
    });
  const first = cell(list!.props, 0);
  expect(styleOf(first).width).toBeLessThanOrEqual(390 / 3);
  const tile = first.props.children as Node;
  expect(tile.props.event).toBe(items[0]!.event);
  (tile.props.onPress as () => void)();
  expect(opened).toEqual(["message-9"]);
  call(list!, "onEndReached");
  expect(ends).toEqual(["page"]);
  // A grid with no next page to read does not ask for one.
  const [last] = nodes(grid(), "FlashList");
  expect(last!.props.onEndReached).toBeUndefined();
});

/** The Links, Docs and starred lists as the gallery and the starred screen draw them: text rows in the kit's paged section. */
function shelf(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(PagedSection, {
    noun: "links",
    empty: "No links yet.",
    read: {
      items: [],
      state: "ready",
      failed: false,
      hasMore: false,
      loadingMore: false,
      loadMore: noop,
      retry: () => calls.push("retry"),
      ...extra,
    },
    row: (row: r<Parameters<typeof textRowContent>[0]>) =>
      textRowContent(row, (url: string) => calls.push(url)),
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
    const { calls, tree } = shelf({ items: [withLink, edited] });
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
    const { tree } = shelf({ items: [file] });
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
      "Reading links…",
    ]);
    expect(nodes(reading.tree, spinner(kind))).toHaveLength(1);
    const failed = shelf({ state: "failed", failed: true });
    expect(said(failed.tree)).toContain("Could not read links.");
    const again =
      kind === "ios"
        ? nodes(failed.tree, "SwiftButton").find((node) =>
            text(node).includes("Try again"),
          )!
        : nodes(failed.tree, "ButtonView").find(
            (node) => node.props.label === "Try again",
          )!;
    call(again, kind === "ios" ? "onPress" : "onButtonPress");
    expect(failed.calls).toEqual(["retry"]);
    expect(said(shelf({ state: "empty" }).tree)).toContain("No links yet.");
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
  const more = { hasMore: true, loadMore: () => asked.push("page") };
  useThemeKind("ios");
  const ios = shelf({ items: rows, ...more }).tree;
  expect(formRows(ios).map((row) => row.label)).toEqual([
    "Message 9, Today",
    "Message 8, Today",
  ]);
  expect(onAppearOf(ios, "Message 9, Today")).toHaveLength(0);
  const last = onAppearOf(ios, "Message 8, Today");
  expect(last).toHaveLength(1);
  last[0]!();
  expect(asked).toEqual(["page"]);
  // A page on its way is not asked for again.
  expect(
    onAppearOf(
      shelf({ items: rows, ...more, loadingMore: true }).tree,
      "Message 8, Today",
    ),
  ).toHaveLength(0);
  useThemeKind("android");
  const android = shelf({ items: rows, ...more }).tree;
  expect(formRows(android).map((row) => row.label)).toEqual([
    "Message 9, Today",
    "Message 8, Today",
    "Show more links",
  ]);
  pressRow(android, "Show more links");
  expect(asked).toEqual(["page", "page"]);
  expect(
    rowOf(
      shelf({ items: rows, ...more, loadingMore: true }).tree,
      "Show more links",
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
  const { tree } = shelf({ items: [row] });
  expect(said(tree)).toContain("Bring the cake");
  expect(said(tree)).toContain("Mum · Today");
});

test("the gallery's scope is the native segmented control: Media, Links and Docs each with its count, and a tap picks one", () => {
  // iOS draws SwiftUI's picker where the build has no module for the titles' size (the module's own control is tested with the kit's).
  segmentedControl.available = false;
  const picked: string[] = [];
  const scopes = (extra: r<Record<string, unknown>> = {}) =>
    draw(GalleryScopes, {
      tab: "links",
      counts: { media: 248, links: 12, docs: 3 },
      onSelect: (tab: string) => picked.push(tab),
      ...extra,
    });
  /** The scope's options as a person sees them, whichever the platform draws. */
  const options = (tree: unknown, kind: ThemeKind) =>
    kind === "ios"
      ? nodes(nodes(tree, "Picker")[0], "SwiftText").map((node) => ({
          label: text(node),
          key: modifierOf(node, "tag").tag as string,
        }))
      : (
          nodes(tree, "ConnectedButtonGroupView")[0]?.props.segments as {
            key: string;
            label: string;
          }[]
        ).map((segment) => ({ label: segment.label, key: segment.key }));
  for (const kind of KINDS) {
    useThemeKind(kind);
    picked.length = 0;
    const tree = scopes();
    expect(options(tree, kind).map((option) => option.label)).toEqual([
      "Media 248",
      "Links 12",
      "Docs 3",
    ]);
    if (kind === "ios") {
      const [picker] = nodes(tree, "Picker");
      expect(picker!.props).toMatchObject({
        label: "Show",
        selection: "links",
      });
      expect(options(tree, kind).map((option) => option.key)).toEqual([
        "media",
        "links",
        "docs",
      ]);
      const choose = picker!.props.onSelectionChange as (key: string) => void;
      choose("docs");
      choose("media");
      // A key that is none of the shelves leaves the shelf as it is.
      choose("elsewhere");
      expect(picked).toEqual(["docs", "media", "links"]);
    } else {
      // M3 Expressive's connected button group (AD0-57, AD1-4): one segment per shelf, the chosen one marked.
      const [group] = nodes(tree, "ConnectedButtonGroupView");
      expect(group?.props).toMatchObject({
        description: "Show",
        selected: "links",
      });
      expect(options(tree, kind).map((option) => option.key)).toEqual([
        "media",
        "links",
        "docs",
      ]);
      const choose = group?.props.onSegmentChosen as (
        event: r<{ nativeEvent: { key: string } }>,
      ) => void;
      choose({ nativeEvent: { key: "docs" } });
      choose({ nativeEvent: { key: "media" } });
      expect(picked).toEqual(["docs", "media"]);
    }
    // Before the first read each shelf is named without a count.
    expect(
      options(scopes({ tab: "media", counts: null }), kind).map(
        (option) => option.label,
      ),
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
    // Disappearing messages, encryption and who may change the group are in Privacy & Security.
    expect(formRows(settings).map((row) => row.label)).toEqual([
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
  // Without the invite link a member has no settings card but still sees who may change the group (in Privacy & Security), and Exit.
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
  ).toEqual([]);
  expect(member.permissions).toBe("Every member can edit this group's info.");
  expect(typeof member.exit).toBe("function");
  expect(member.invite).toBeUndefined();
});
