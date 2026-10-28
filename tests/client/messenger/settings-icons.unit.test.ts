import { expect, test } from "bun:test";
import "./ui.support";
import { call, formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import type { NotificationStatus } from "../../../packages/client/messenger/src/features/auth/notification-permission";
import { systemRow } from "../../../packages/client/messenger/src/features/account/components/settings/system-notifications";
import {
  draw,
  env,
  everyNode,
  modifierOf,
  modifiersOf,
  nodes,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  logos,
} from "./ui.support";

// What leads each Settings row (the owner's review: the real WhatsApp logo,
// one neutral grey for the information rows, the accent for the rows that do
// something), and the Notifications section: its preview switch on Android,
// the system's permission on iOS (and the way to its settings), and the Muted
// chats row in it. The groups are render-only.
// The account's avatar is the form's profile now (the kit's header avatar, at
// its own size: ui-kit-patterns.unit.test.ts), and a Space's tile is the kit's
// row tile like any other (ui-kit-form-rows.unit.test.ts).

const dir = "account/components/settings";
const AccountGroup = await feature(`${dir}/AccountGroup.tsx`, "AccountGroup");
const ChatAppsGroup = await feature(
  `${dir}/ChatAppsGroup.tsx`,
  "ChatAppsGroup",
);
const DevicesGroup = await feature(`${dir}/DevicesGroup.tsx`, "DevicesGroup");
const StorageGroup = await feature(`${dir}/StorageGroup.tsx`, "StorageGroup");
const SpacesGroup = await feature(`${dir}/SpacesGroup.tsx`, "SpacesGroup");
const SpaceRowView = await feature(`${dir}/SpacesGroup.tsx`, "SpaceRowView");
const NotificationsGroup = await feature(
  `${dir}/NotificationsGroup.tsx`,
  "NotificationsGroup",
);
const { ICONS } =
  await import("../../../packages/client/messenger/src/ui/icons");
// Loaded here, after the mocked native modules are in place (it needs React Native's `Linking` and Sentry).
const { openSystemSettings } =
  await import("../../../packages/client/messenger/src/lib/platform/settings");

const noop = () => undefined;
const KINDS = ["ios", "android"] as const;
type Kind = (typeof KINDS)[number];

/** Draws as this platform: the theme and what React Native says of the system. */
function onPlatform(kind: Kind) {
  useThemeKind(kind);
  env.system.os = kind;
}

const labels = (tree: unknown) => formRows(tree).map((row) => row.label);
/** The spinner of a wait, as each platform draws it. */
const spinners = (tree: unknown, kind: Kind) =>
  nodes(tree, kind === "ios" ? "ProgressView" : "LoadingIndicator");

const read = (items: unknown[] = []) => ({
  items,
  state: "ready",
  failed: false,
  hasMore: false,
  loadingMore: false,
  loadMore: noop,
  retry: noop,
});

/** The fills drawn: a view's background. */
const fills = (tree: unknown) =>
  everyNode(tree)
    .map((node: r<Node>) => styleOf(node).backgroundColor)
    .filter((fill) => fill !== undefined);

test("each app's row shows its real logo (C137), the kit's BrandLogo at the size of the other tiles", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const tile = env.theme.size.tile.row;
    for (const network of [
      "whatsapp",
      "instagram",
      "facebook_messenger",
    ] as const) {
      const group = draw(ChatAppsGroup, {
        read: read([
          {
            key: network,
            network,
            name: network,
            detail: null,
            notice: null,
            onAsk: noop,
          },
        ]),
        caption: "",
        onLink: noop,
        unlinking: false,
      });
      const frame = nodes(group, "View").find(
        (node) => logos(node).length > 0 && styleOf(node).width !== undefined,
      );
      expect(styleOf(frame!)).toMatchObject({ width: tile, height: tile });
      // Decoration: the row's title names the app.
      expect(frame?.props.accessibilityElementsHidden).toBe(true);
      expect(logos(frame)).toEqual([network]);
      expect(symbols(frame, "whatsapp")).toHaveLength(0);
      expect(symbols(frame, "instagram")).toHaveLength(0);
    }
  }
});

/** The Android tiles' fills in a tree: the grey of an information row's tile and the accent fill of an action's (AD2-2: the accent reads at 4.5:1 on every surface, so it is never near the grey). */
function tileFills(tree: unknown) {
  const { surface, accent } = env.theme.color;
  const drawn = fills(tree);
  return {
    neutral: drawn.includes(surface.screen.inset),
    accent: drawn.includes(accent.fill),
  };
}

test("information and navigation rows lead with one neutral grey tile, never a hue; the rows that add something lead with the accent's", () => {
  onPlatform("android");
  const hues = env.theme.spaceIconTints.map((tint) => tint.background);
  const device = draw(DevicesGroup, {
    read: read([
      {
        key: "d1",
        title: "This phone",
        lastActive: null,
        current: true,
        onRevoke: noop,
      },
    ]),
    footer: "",
    revoking: false,
  });
  const storage = draw(StorageGroup, {
    size: "0 B",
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
    expect(tileFills(tree)).toEqual({ neutral: true, accent: false });
    for (const hue of hues) expect(fills(tree)).not.toContain(hue);
  }
  // The rows that add: Link a chat app and New Space. The way to sign in opens a page like any navigation row (AD2-2).
  const link = draw(ChatAppsGroup, {
    read: read(),
    caption: "",
    onLink: noop,
    unlinking: false,
  });
  const spaces = draw(SpacesGroup, {
    read: read(),
    space: () => null,
    onNew: noop,
  });
  const signIn = draw(AccountGroup, {
    view: { kind: "signed_out", onSignIn: noop },
  });
  for (const tree of [link, spaces])
    expect(tileFills(tree)).toEqual({ neutral: false, accent: true });
  expect(tileFills(signIn)).toEqual({ neutral: true, accent: false });
  // iOS draws a row's symbol bare in its column, with no fill to be a hue.
  onPlatform("ios");
  const bare = draw(StorageGroup, {
    size: "0 B",
    result: "",
    disabled: false,
    onClear: noop,
  });
  expect(tileFills(bare)).toEqual({ neutral: false, accent: false });
  expect(symbols(bare, "photo")).toHaveLength(1);
});

function notifications(extra: r<Record<string, unknown>>) {
  const changes: boolean[] = [];
  const props = {
    system: null,
    preview: {
      value: true,
      reading: false,
      saving: false,
      onChange: (value: boolean) => changes.push(value),
    },
    caption:
      "Applies to this phone only. Your lock-screen settings still apply.",
    muted: null,
    ...extra,
  };
  return { changes, tree: draw(NotificationsGroup, props) };
}

test("the preview switch is this phone's: it flips the setting, and is off while it is saved", () => {
  onPlatform("android");
  const { changes, tree } = notifications({});
  expect(said(tree)).toContain("Notifications");
  expect(said(tree)).toContain("Applies to this phone only.");
  // Android's switch row toggles from anywhere on it.
  const toggle = (row: unknown) =>
    modifierOf(nodes(row, "ListItem")[0]!, "toggleable") as unknown as {
      eventListener: () => void;
      role: string;
    };
  expect(toggle(tree).role).toBe("switch");
  toggle(tree).eventListener();
  expect(changes).toEqual([false]);
  expect(nodes(tree, "ComposeSwitch")[0]?.props).toMatchObject({
    value: true,
    enabled: true,
  });
  const saving = notifications({
    preview: { value: false, reading: false, saving: true, onChange: noop },
  }).tree;
  expect(nodes(saving, "ComposeSwitch")[0]?.props).toMatchObject({
    value: false,
    enabled: false,
  });
  expect(
    modifiersOf(nodes(saving, "ListItem")[0]!).some(
      (modifier) => modifier.$type === "toggleable",
    ),
  ).toBe(false);
  // On iOS the same switch is SwiftUI's Toggle.
  onPlatform("ios");
  const ios = notifications({});
  const row = nodes(ios.tree, "Toggle")[0]!;
  expect(row.props.isOn).toBe(true);
  call(row, "onIsOnChange", false);
  expect(ios.changes).toEqual([false]);
  const off = notifications({
    preview: { value: true, reading: false, saving: true, onChange: noop },
  }).tree;
  expect(modifierOf(nodes(off, "Toggle")[0]!, "disabled").disabled).toBe(true);
});

test("until the setting is read the row shows no value: a waiting row, never a switch", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const draws = (reading: boolean) =>
      notifications({
        preview: { value: undefined, reading, saving: false, onChange: noop },
      }).tree;
    const waiting = draws(true);
    expect(nodes(waiting, "Toggle")).toHaveLength(0);
    expect(nodes(waiting, "ComposeSwitch")).toHaveLength(0);
    expect(labels(waiting)).toEqual(["Show sender and message preview"]);
    expect(rowOf(waiting, "Show sender and message preview").press).toBe(
      undefined,
    );
    // The wait is the system spinner.
    expect(spinners(waiting, kind)).toHaveLength(1);
    // A setting that could not be read stays out of reach, without a spinner.
    const failed = draws(false);
    expect(spinners(failed, kind)).toHaveLength(0);
    expect(nodes(failed, "Toggle")).toHaveLength(0);
    expect(nodes(failed, "ComposeSwitch")).toHaveLength(0);
  }
});

test("on iOS there is no preview switch (the lock screen's settings own it) and on Android no system row", () => {
  onPlatform("ios");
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
    muted: null,
  });
  expect(nodes(ios, "Toggle")).toHaveLength(0);
  expect(labels(ios)).toEqual([
    "Allow notifications, On. Opens your phone's settings",
  ]);
  onPlatform("android");
  expect(labels(notifications({}).tree)).toEqual([
    "Show sender and message preview",
  ]);
});

/** The iOS notifications group for a status, as the section draws it. */
function systemGroup(
  status: NotificationStatus | null,
  calls: wr<string[]>,
  asking = false,
) {
  return draw(NotificationsGroup, {
    system: {
      ...systemRow(status),
      asking,
      onAsk: () => calls.push("ask"),
      onOpen: () => calls.push("settings"),
    },
    preview: null,
    caption: "",
    muted: null,
  });
}

test("on iOS a person who was never asked is asked, with the system's own prompt: the row says so and does not open the settings, which would have nothing to turn on", () => {
  onPlatform("ios");
  const calls: string[] = [];
  const tree = systemGroup("not_determined", calls);
  const label = "Turn on notifications. Asks your phone to allow them";
  expect(labels(tree)).toEqual([label]);
  // It is an action and not a value: no On or Off, no disclosure chevron.
  expect(nodes(tree, "SwiftImage")).toHaveLength(0);
  expect(nodes(tree, "Toggle")).toHaveLength(0);
  pressRow(tree, label);
  expect(calls).toEqual(["ask"]);
  // While the prompt shows the row waits.
  const asking = systemGroup("not_determined", calls, true);
  expect(rowOf(asking, label).disabled).toBe(true);
  expect(spinners(asking, "ios")).toHaveLength(1);
  // The answer is the status from then on: denied shows Off and opens the settings.
  expect(labels(systemGroup("denied", calls))).toEqual([
    "Allow notifications, Off. Opens your phone's settings",
  ]);
});

test("on iOS a person who answered sees what the system holds, and the row opens the system's settings, where it changes; there is no switch", () => {
  onPlatform("ios");
  const states: [NotificationStatus, string][] = [
    ["granted", "On"],
    ["provisional", "On"],
    ["ephemeral", "On"],
    ["denied", "Off"],
  ];
  for (const [status, value] of states) {
    const calls: string[] = [];
    const tree = systemGroup(status, calls);
    const label = `Allow notifications, ${value}. Opens your phone's settings`;
    expect(labels(tree)).toEqual([label]);
    expect(text(nodes(tree, "SwiftText").at(-1))).toBe(value);
    expect(
      nodes(tree, "SwiftImage").map((image) => image.props.systemName),
    ).toEqual([ICONS.forward.ios]);
    pressRow(tree, label);
    expect(calls).toEqual(["settings"]);
    expect(nodes(tree, "Toggle")).toHaveLength(0);
    // No caption: the lock-screen settings are the system's.
    expect(nodes(tree, "Section")[0]?.props.footer).toBeUndefined();
  }
  // Until the system answers the row has no value, and opens the settings.
  const calls: string[] = [];
  const unknown = systemGroup(null, calls);
  const label = "Allow notifications. Opens your phone's settings";
  expect(labels(unknown)).toEqual([label]);
  pressRow(unknown, label);
  expect(calls).toEqual(["settings"]);
});

test("notifications list how many chats are muted when that is known, as information and not a button, and no row before", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const draws = (muted: string | null) => notifications({ muted }).tree;
    const tree = draws("2");
    expect(labels(tree)).toContain("Muted chats, 2");
    expect(rowOf(tree, "Muted chats, 2").press).toBeUndefined();
    expect(symbols(tree, "mute")).toHaveLength(0);
    expect(said(draws("3+"))).toContain("3+");
    expect(said(draws(null))).not.toContain("Muted chats");
  }
});

test("the iOS notifications row asks while the app has never asked, and otherwise shows the permission as it stands", () => {
  expect(systemRow(undefined)).toEqual({ ask: false, value: null });
  expect(systemRow(null)).toEqual({ ask: false, value: null });
  expect(systemRow("not_determined")).toEqual({ ask: true, value: null });
  expect(systemRow("denied")).toEqual({ ask: false, value: "Off" });
  for (const allowed of ["granted", "provisional", "ephemeral"] as const)
    expect(systemRow(allowed)).toEqual({ ask: false, value: "On" });
});

test("the row opens this app's page in the system's settings, and reports a page that would not open", async () => {
  const opened: string[] = [];
  const reported: unknown[] = [];
  openSystemSettings(
    {
      openSettings: () => {
        opened.push("settings");
        return Promise.resolve();
      },
    },
    (error: unknown) => reported.push(error),
  );
  const failure = new Error("no settings");
  openSystemSettings(
    {
      openSettings: () => {
        opened.push("again");
        return Promise.reject(failure);
      },
    },
    (error: unknown) => reported.push(error),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(opened).toEqual(["settings", "again"]);
  expect(reported).toEqual([failure]);
});

test("Muted chats is a row of the Notifications section, under its header and above its caption, and leads with a glyph only where the section's other row has one", () => {
  const caption =
    "Applies to this phone only. Your lock-screen settings still apply.";
  onPlatform("android");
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
  onPlatform("ios");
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
