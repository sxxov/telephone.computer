import { expect, test } from "bun:test";
import { videoLabel } from "../../../packages/client/messenger/src/features/chat-settings/gallery";
import { sourceFeaturesOf } from "../../../packages/client/messenger/src/features/chat-settings/features";
import { NO_FEATURES } from "./chat-features.support";
import { message } from "./read-model.support";
import {
  createElement,
  draw,
  loadSource,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The chat settings' rows for what a source reports (M14): the gallery's row
// and strip, the members, the gallery's own rows, and the source rows the
// runtime's features fill in. The views are render-only.

const dir = "features/chat-settings/components";
const MediaGroup = await loadSource(`${dir}/MediaGroup.tsx`, "MediaGroup");
const MembersGroup = await loadSource(
  `${dir}/MembersGroup.tsx`,
  "MembersGroup",
);
const SourceGroups = await loadSource(
  `${dir}/SourceGroups.tsx`,
  "SourceGroups",
);
const ThumbnailView = await loadSource(
  `${dir}/ThumbnailView.tsx`,
  "ThumbnailView",
);
const FileRow = await loadSource(`${dir}/GalleryRows.tsx`, "FileRow");
const LinkRow = await loadSource(`${dir}/GalleryRows.tsx`, "LinkRow");
const noop = () => undefined;
const call = (node: r<Node>, prop = "onPress") =>
  (node.props[prop] as () => void)();
const NOW = Date.parse(message(9).sentAt);

test("the gallery's row shows the chat's total under a strip of its newest photos, and opens the gallery", () => {
  useThemeKind("ios-glass");
  const opened: string[] = [];
  const tree = draw(MediaGroup, {
    value: "248",
    strip: [createElement("View", { key: "a", testID: "tile-a" })],
    onOpen: () => opened.push("open"),
  });
  call(pressable(tree, "Media, links and docs, 248"));
  expect(opened).toEqual(["open"]);
  expect(
    nodes(tree, "View").some((node: r<Node>) => node.props.testID === "tile-a"),
  ).toBe(true);
  expect(symbols(tree, "photos")).toHaveLength(1);
  // A chat with links and files and no photos has the row and no strip.
  const bare = draw(MediaGroup, { value: "3", strip: null, onOpen: noop });
  expect(
    nodes(bare, "View").some((node: r<Node>) => node.props.testID === "tile-a"),
  ).toBe(false);
  expect(text(bare)).toContain("3");
});

function members(extra: r<Record<string, unknown>> = {}) {
  return draw(MembersGroup, {
    rows: [
      { userId: "mum", name: "Mum", role: "Admin", self: false },
      { userId: "account", name: "You", role: "Member", self: true },
    ],
    total: 8,
    canViewAll: true,
    loadingMore: false,
    onViewAll: noop,
    ...extra,
  });
}

test("each member is a row with their name and role, and View all names how many there are", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = members({ onViewAll: () => calls.push("all") });
  expect(text(tree)).toContain("Mum");
  expect(text(tree)).toContain("Admin");
  expect(text(tree)).toContain("YouMember");
  call(pressable(tree, "View all 8"));
  expect(calls).toEqual(["all"]);
  // Once everyone is listed there is nothing to open; while the rest load the row waits.
  expect(text(members({ canViewAll: false }))).not.toContain("View all");
  expect(
    pressable(members({ loadingMore: true }), "View all 8").props.disabled,
  ).toBe(true);
});

test("a photo's tile draws the picture, a video's names itself and a photo not yet read says Photo", () => {
  useThemeKind("ios-glass");
  const image = {
    uri: "file:///a.png",
    attempt: 0,
    onLoad: noop,
    onError: noop,
  };
  const drawn = draw(ThumbnailView, { image, label: "Photo", size: 100 });
  expect(nodes(drawn, "Image")).toHaveLength(1);
  expect(styleOf(nodes(drawn, "View")[0]!)).toMatchObject({
    width: 100,
    height: 100,
  });
  expect(nodes(drawn, "View")[0]!.props.accessibilityLabel).toBe("Photo");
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

test("a file row names the file with its size and day, and a link row opens its first link", () => {
  useThemeKind("ios-glass");
  const file = draw(FileRow, {
    item: {
      event: message(9, {
        media: "h",
        mediaKind: "file",
        mediaName: "notes.txt",
        mediaSize: 2048,
      }),
      links: [],
    },
    now: NOW,
  });
  expect(text(file)).toContain("notes.txt");
  expect(text(file)).toContain("2 KB · Today");
  const opened: string[] = [];
  const link = draw(LinkRow, {
    item: {
      event: message(9, { text: "Menu: https://example.com/menu" }),
      links: ["https://example.com/menu"],
    },
    now: NOW,
    onOpen: (url: string) => opened.push(url),
  });
  call(pressable(link, "https://example.com/menu, Today"));
  expect(opened).toEqual(["https://example.com/menu"]);
  expect(text(link)).toContain("Menu: https://example.com/menu");
  // A message whose edit took the link out is shown as words, with nothing to open.
  const words = draw(LinkRow, {
    item: { event: message(9, { text: "edited" }), links: [] },
    now: NOW,
    onOpen: noop,
  });
  expect(nodes(words, "Pressable")).toHaveLength(0);
  expect(text(words)).toContain("edited");
});

function source(
  features: r<Record<string, unknown>>,
  extra: r<Record<string, unknown>> = {},
) {
  return draw(SourceGroups, {
    features,
    network: "whatsapp",
    title: "Tan family",
    exit: "idle",
    report: "idle",
    asking: null,
    onAsk: noop,
    onConfirm: noop,
    onCancel: noop,
    ...extra,
  });
}

test("a group the source reports in full shows its description, settings, invite link and Exit, and never Report", () => {
  useThemeKind("ios-glass");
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
  const tree = source(features, {
    onAsk: (action: string) => calls.push(`ask ${action}`),
  });
  const shown = text(tree);
  expect(shown).toContain("Sunday lunch plans");
  expect(shown).toContain("Disappearing messages");
  expect(shown).toContain("7 days");
  expect(shown).toContain("Messages are end-to-end encrypted");
  expect(shown).toContain("Only admins can edit this group's info.");
  call(pressable(tree, "Invite via link"));
  call(pressable(tree, "Exit group"));
  expect(calls).toEqual(["invite", "ask exit"]);
  expect(shown).not.toContain("Report group");
  expect(
    nodes(tree, "Pressable").some((node: r<Node>) =>
      String(node.props.accessibilityLabel).includes("Report"),
    ),
  ).toBe(false);
});

test("a direct chat or a source that reports nothing shows no source option", () => {
  useThemeKind("ios-glass");
  expect(
    text(
      source(
        sourceFeaturesOf(NO_FEATURES, {
          invite: noop,
          exit: () => Promise.resolve(),
        }),
      ),
    ),
  ).toBe("");
  // Without the invite link a member still sees the group's settings and Exit.
  const member = text(
    source(
      sourceFeaturesOf(
        { ...NO_FEATURES, leave: true, encryption: "end_to_end" },
        { invite: noop, exit: () => Promise.resolve() },
      ),
    ),
  );
  expect(member).toContain("Encryption");
  expect(member).not.toContain("Invite via link");
  expect(member).toContain("Exit group");
});
