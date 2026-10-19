import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, said } from "./space-native.support";
import { feature } from "./chats.support";
import {
  draw,
  env,
  everyNode,
  nodes,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
  logos,
} from "./ui.support";

// What leads each Settings row (the owner's review: the misaligned avatar glyph,
// the real WhatsApp logo, one neutral grey for the tiles), and the section
// Muted chats sits in. The views are render-only.

const dir = "account/components/settings";
const ProfileGroup = await feature(`${dir}/ProfileGroup.tsx`, "ProfileGroup");
const ChatAppsGroup = await feature(
  `${dir}/ChatAppsGroup.tsx`,
  "ChatAppsGroup",
);
const DevicesGroup = await feature(`${dir}/DevicesGroup.tsx`, "DevicesGroup");
const StorageGroup = await feature(`${dir}/StorageGroup.tsx`, "StorageGroup");
const SpaceRowView = await feature(`${dir}/SpacesGroup.tsx`, "SpaceRowView");
const NotificationsGroup = await feature(
  `${dir}/NotificationsGroup.tsx`,
  "NotificationsGroup",
);

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];

const profile = (name: string | null) =>
  draw(ProfileGroup, {
    view: {
      kind: "signed_in",
      name,
      signedIn: "Signed in with Google",
      seed: "user-1",
      signingOut: false,
      signOutFailed: false,
      onSignOut: noop,
    },
  });

/** The fills of every view in a tree. */
/** The fills drawn: a view's background, or an expressive shape's path. */
const fills = (tree: unknown) =>
  everyNode(tree)
    .map((node: r<Node>) =>
      node.type === "Path" ? node.props.fill : styleOf(node).backgroundColor,
    )
    .filter((fill) => fill !== undefined);

test("the account's avatar is the size of the other rows' tiles, with the name's initials, or a person glyph centred in the circle until there is a name", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tile = env.theme.size.iconTile;
    const named = profile("Test Person");
    expect(
      nodes(named, "View").some(
        (node) => styleOf(node).width === tile && styleOf(node).height === tile,
      ),
    ).toBe(true);
    expect(text(named)).toContain("TP");
    expect(symbols(named, "person")).toHaveLength(0);
    const unnamed = profile(null);
    expect(symbols(unnamed, "person")).toHaveLength(1);
    // The glyph's box covers the circle and centres it, so the empty initials' line does not push it down.
    const box = nodes(unnamed, "View").find(
      (node) =>
        styleOf(node).position === "absolute" &&
        styleOf(node).justifyContent === "center" &&
        symbols(node, "person").length === 1,
    );
    expect(styleOf(box!)).toMatchObject({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: "center",
    });
  }
});

test("each app's row shows its real logo (C137), the kit's BrandLogo at the size of the other tiles", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tile = env.theme.size.iconTile;
    for (const network of [
      "whatsapp",
      "instagram",
      "facebook_messenger",
    ] as const) {
      const group = draw(ChatAppsGroup, {
        apps: [
          {
            key: network,
            network,
            name: network,
            detail: null,
            notice: null,
            onAsk: noop,
          },
        ],
        caption: "",
        onLink: noop,
        more: null,
        unlinking: false,
      });
      const frame = nodes(group, "View").find(
        (node) => logos(node).length > 0 && styleOf(node).width !== undefined,
      );
      const logo = frame;
      expect(styleOf(frame!)).toMatchObject({ width: tile, height: tile });
      // Decoration: the row's title names the app.
      expect(frame?.props.accessibilityElementsHidden).toBe(true);
      expect(logos(logo)).toEqual([network]);
      expect(symbols(logo, "whatsapp")).toHaveLength(0);
      expect(symbols(logo, "instagram")).toHaveLength(0);
    }
  }
});

test("information rows lead with one neutral grey tile, never a hue", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const muted = env.theme.tokens.muted;
    const hues = env.theme.spaceIconTints.map((tint) => tint.background);
    const device = draw(DevicesGroup, {
      devices: [
        {
          key: "d1",
          title: "This phone (Pixel 8)",
          lastActive: null,
          current: true,
          onRevoke: noop,
        },
      ],
      state: "ready",
      failure: "",
      onRetry: noop,
      more: null,
      footer: "",
      revoking: false,
    });
    const storage = draw(StorageGroup, {
      size: "0 bytes",
      result: "",
      disabled: false,
      onClear: noop,
    });
    const space = draw(SpaceRowView, {
      name: "Falcon team",
      subtitle: "Owner · 1 member",
      onOpen: noop,
    });
    for (const tree of [device, storage, space]) {
      expect(fills(tree)).toContain(muted);
      for (const hue of hues) expect(fills(tree)).not.toContain(hue);
    }
    // On Android a Space's tile is M3 Expressive's 9-sided cookie (ui.md 1.10); iOS keeps its tile.
    expect(nodes(space, "Path").length > 0).toBe(kind === "android");
  }
});

test("Muted chats is a row of the Notifications section, under its header and above its caption, and leads with a glyph only where the section's other row has one", () => {
  const caption =
    "Applies to this phone only. Your lock-screen settings still apply.";
  useThemeKind("android");
  const android = draw(NotificationsGroup, {
    system: null,
    preview: { value: true, reading: false, saving: false, onChange: noop },
    caption,
    muted: "2",
  });
  // One section: its header first, the caption last, nothing between the two rows.
  const words = said(android);
  expect(words.indexOf("Notifications")).toBeLessThan(
    words.indexOf("Muted chats"),
  );
  expect(words.indexOf("Muted chats")).toBeLessThan(words.indexOf(caption));
  // Android's preview switch row has no glyph, so Muted chats has none and the titles line up.
  expect(symbols(android, "mute")).toHaveLength(0);
  useThemeKind("ios");
  const ios = draw(NotificationsGroup, {
    system: {
      ask: false,
      value: "On",
      asking: false,
      onAsk: noop,
      onOpen: noop,
    },
    preview: null,
    caption: "",
    muted: "2",
  });
  const sections = nodes(ios, "Section");
  expect(sections).toHaveLength(1);
  expect(sections[0]?.props.title).toBe("Notifications");
  expect(formRows(ios).map((row) => row.label)).toEqual([
    "Allow notifications, On. Opens your phone's settings",
    "Muted chats, 2",
  ]);
  expect(symbols(ios, "bell")).toHaveLength(1);
  expect(symbols(ios, "mute")).toHaveLength(1);
});
