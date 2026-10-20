import { expect, test } from "bun:test";
import "./ui.support";
import { call, formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import type { NotificationStatus } from "../../../packages/client/messenger/src/features/auth/notification-permission";
import { systemRow } from "../../../packages/client/messenger/src/features/account/components/settings/system-notifications";
import {
  createElement,
  draw,
  env,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  type ThemeKind,
  logos,
} from "./ui.support";

// The Settings screen's groups (ui.md 3.10) as a native list (C132): a SwiftUI
// `Form` on iOS and Material 3 list items on Android. Each group's rows, what
// each row does, and the button a row that is not itself a button gets. The
// views are render-only; the sections' hooks feed them, and the confirmations
// are asked through `ConfirmHost` (settings-native.unit.test.ts).

const dir = "account/components/settings";
const ProfileGroup = await feature(`${dir}/ProfileGroup.tsx`, "ProfileGroup");
const ChatAppsGroup = await feature(
  `${dir}/ChatAppsGroup.tsx`,
  "ChatAppsGroup",
);
const DevicesGroup = await feature(`${dir}/DevicesGroup.tsx`, "DevicesGroup");
const NotificationsGroup = await feature(
  `${dir}/NotificationsGroup.tsx`,
  "NotificationsGroup",
);
const SpacesGroup = await feature(`${dir}/SpacesGroup.tsx`, "SpacesGroup");
const SpaceRowView = await feature(`${dir}/SpacesGroup.tsx`, "SpaceRowView");
const StorageGroup = await feature(`${dir}/StorageGroup.tsx`, "StorageGroup");
const PrivacyGroup = await feature(`${dir}/PrivacyGroup.tsx`, "PrivacyGroup");
const FormRow = await load("form/FormRow.tsx", "FormRow");
const FormScreen = await load("form/FormScreen.tsx", "FormScreen");

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];
const labels = (tree: unknown) => formRows(tree).map((row) => row.label);
/** The colour an iOS title is drawn in, or undefined for the system label. */
const titleColor = (tree: unknown, title: string) =>
  modifiersOf(
    nodes(tree, "SwiftText").find((node) => text(node) === title)!,
  ).find((modifier) => modifier.$type === "foregroundStyle")?.style;
/** The spinner of a wait, as each platform draws it. */
const spinners = (tree: unknown, kind: ThemeKind) =>
  nodes(tree, kind === "ios" ? "ProgressView" : "CircularProgress");

function profile(extra: r<Record<string, unknown>>) {
  const calls: string[] = [];
  const view = {
    kind: "signed_in",
    name: null,
    signedIn: "Signed in with Apple",
    seed: "user-1",
    signingOut: false,
    signOutFailed: false,
    onSignOut: () => calls.push("sign out"),
    ...extra,
  };
  return { calls, tree: draw(ProfileGroup, { view }) };
}

test("the profile row names the account and how it signed in, never an email, and Sign out is a destructive button", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = profile({ name: "Aisha Rahman" });
    expect(labels(tree)).toEqual([
      "Aisha Rahman, Signed in with Apple",
      "Sign out",
    ]);
    expect(said(tree)).not.toContain("@");
    expect(text(tree)).toContain("AR");
    pressRow(tree, "Sign out");
    expect(calls).toEqual(["sign out"]);
    expect(labels(profile({}).tree)[0]).toBe(
      "Your account, Signed in with Apple",
    );
    // While it runs the row waits.
    const busy = profile({ signingOut: true }).tree;
    expect(rowOf(busy, "Sign out").disabled).toBe(true);
    expect(said(profile({ signOutFailed: true }).tree)).toContain(
      "this phone is signed out",
    );
  }
  useThemeKind("ios");
  expect(titleColor(profile({}).tree, "Sign out")).toBe(
    env.theme.tokens.destructive,
  );
  useThemeKind("android");
  expect(nodes(profile({}).tree, "ListItem")[1]?.props.colors).toMatchObject({
    contentColor: env.theme.tokens.destructive,
  });
});

test("without a signed-in account the top says why, and offers the way on", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const draws = (view: r<Record<string, unknown>>) =>
      draw(ProfileGroup, { view });
    expect(said(draws({ kind: "checking" }))).toContain(
      "Checking your account…",
    );
    expect(said(draws({ kind: "unconfigured" }))).toContain("not set up");
    const failed = draws({
      kind: "failed",
      onRetry: () => calls.push("retry"),
    });
    pressRow(failed, "Try again");
    const out = draws({ kind: "signed_out", onSignIn: () => calls.push("in") });
    expect(said(out)).toContain("create Spaces");
    pressRow(out, "Sign in");
    const old = draws({
      kind: "upgrade_required",
      onUpdate: () => calls.push("update"),
    });
    pressRow(old, "Update the app to use your account");
    expect(calls).toEqual(["retry", "in", "update"]);
  }
});

const app = (name: string, network: string, calls: wr<string[]>) => ({
  key: `${network}:1`,
  network,
  name,
  detail: null as string | null,
  notice: null as string | null,
  onAsk: () => calls.push(`ask ${name}`),
});

function chatApps(
  calls: wr<string[]>,
  extra: r<Record<string, unknown>> = {},
  apps = [
    app("WhatsApp", "whatsapp", calls),
    app("Instagram", "instagram", calls),
    app("Messenger", "facebook_messenger", calls),
  ],
) {
  return draw(ChatAppsGroup, {
    apps,
    caption: "3 apps linked. Your logins stay on this phone.",
    onLink: () => calls.push("link"),
    more: null,
    unlinking: false,
    ...extra,
  });
}

test("each linked app is a row marked Linked that asks before unlinking, and Link a chat app goes on to linking", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const tree = chatApps(calls);
    expect(said(tree)).toContain("Chat apps");
    expect(said(tree)).toContain(
      "3 apps linked. Your logins stay on this phone.",
    );
    for (const name of ["WhatsApp", "Instagram", "Messenger"])
      pressRow(tree, `${name}, Linked. Asks before unlinking ${name}`);
    pressRow(tree, "Link a chat app");
    expect(calls).toEqual([
      "ask WhatsApp",
      "ask Instagram",
      "ask Messenger",
      "link",
    ]);
    // Each linked app is shown by its real logo (C137).
    expect(logos(tree)).toEqual([
      "whatsapp",
      "instagram",
      "facebook_messenger",
    ]);
  }
});

test("on iOS an app also swipes to Unlink, destructive and asking first; Android has no swipe, and no chevron anywhere", () => {
  useThemeKind("ios");
  const calls: string[] = [];
  const tree = chatApps(calls);
  const swipes = nodes(tree, "SwipeActions");
  expect(swipes).toHaveLength(3);
  const [button] = nodes(
    nodes(swipes[0], "SwipeActions.Actions")[0],
    "SwiftButton",
  );
  expect(button?.props).toMatchObject({ label: "Unlink", role: "destructive" });
  call(button!);
  expect(calls).toEqual(["ask WhatsApp"]);
  // Only the row that opens a page has the disclosure chevron.
  expect(
    nodes(tree, "SwiftImage").map((image) => image.props.systemName),
  ).toEqual(["chevron.forward"]);
  useThemeKind("android");
  const android = chatApps([]);
  expect(nodes(android, "SwipeActions")).toHaveLength(0);
  expect(nodes(android, "SwiftImage")).toHaveLength(0);
});

test("a linked app's row names its account, and says when its source holds it back or asks something", () => {
  useThemeKind("ios");
  const calls: string[] = [];
  const tree = chatApps(
    calls,
    { caption: "WhatsApp banned this account.\n\n3 apps linked." },
    [
      { ...app("WhatsApp", "whatsapp", calls), detail: "+60 12-345 6789" },
      {
        ...app("Instagram", "instagram", calls),
        detail: "@aisha.rahman",
        notice: "blocked",
      },
      { ...app("Messenger", "facebook_messenger", calls), notice: "warning" },
    ],
  );
  expect(labels(tree).slice(0, 3)).toEqual([
    "WhatsApp, +60 12-345 6789, Linked. Asks before unlinking WhatsApp",
    "Instagram, @aisha.rahman, Paused. Asks before unlinking Instagram",
    "Messenger, Needs attention. Asks before unlinking Messenger",
  ]);
  expect(said(tree)).toContain("WhatsApp banned this account.");
  // The account line sits under the name, in the quiet colour.
  const detail = nodes(tree, "SwiftText").find(
    (node) => text(node) === "+60 12-345 6789",
  );
  expect(modifierOf(detail!, "foregroundStyle").style).toBe(
    env.theme.tokens.mutedForeground,
  );
});

test("while an unlink runs the apps wait, and more accounts are read on request", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const loaded: string[] = [];
    const busy = chatApps([], { unlinking: true });
    expect(
      rowOf(busy, "WhatsApp, Linked. Asks before unlinking WhatsApp").disabled,
    ).toBe(true);
    const more = chatApps([], {
      more: { loading: false, onLoad: () => loaded.push("more") },
    });
    pressRow(more, "Show more apps");
    expect(loaded).toEqual(["more"]);
    const reading = chatApps([], { more: { loading: true, onLoad: noop } });
    expect(rowOf(reading, "Reading apps…").disabled).toBe(true);
    expect(spinners(reading, kind)).toHaveLength(1);
  }
});

function devices(
  extra: r<Record<string, unknown>> = {},
  calls: wr<string[]> = [],
) {
  return draw(DevicesGroup, {
    devices: [
      {
        key: "a",
        title: "This phone (Pixel 8)",
        lastActive: null,
        current: true,
        onRevoke: noop,
      },
      {
        key: "b",
        title: "iPhone 17",
        lastActive: "Last active 2h ago",
        current: false,
        onRevoke: () => calls.push("revoke b"),
      },
    ],
    state: "ready",
    failure: "",
    onRetry: () => calls.push("retry"),
    more: null,
    footer: "",
    revoking: false,
    ...extra,
  });
}

test("this phone says it is this device and has no revoke; another phone shows its model, when it was last active, and a Revoke button", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const tree = devices({}, calls);
    // The words of each row: its title, then what is under it.
    const words = nodes(tree, kind === "ios" ? "SwiftText" : "ComposeText").map(
      (node) => text(node),
    );
    expect(words).toEqual(
      expect.arrayContaining([
        "This phone (Pixel 8)",
        "This device",
        "iPhone 17",
        "Last active 2h ago",
      ]),
    );
    expect(() => pressable(tree, "Revoke This phone (Pixel 8)")).toThrow();
    const button = pressable(tree, "Revoke iPhone 17");
    expect(button.props.disabled).toBe(false);
    call(button);
    expect(calls).toEqual(["revoke b"]);
    // While a revoke runs the button waits.
    expect(
      pressable(devices({ revoking: true }), "Revoke iPhone 17").props.disabled,
    ).toBe(true);
  }
});

test("on iOS Revoke is a destructive glass button and a swipe, both asking first; on Android a tonal button with its words, named for a screen reader", () => {
  useThemeKind("ios");
  const calls: string[] = [];
  const ios = devices({}, calls);
  const button = nodes(ios, "SwiftButton").find((node) =>
    modifiersOf(node).some((modifier) => modifier.$type === "buttonStyle"),
  )!;
  expect(button.props).toMatchObject({ role: "destructive" });
  expect(text(button)).toBe("Revoke");
  // The kit's small button: Liquid Glass like every button (§0 R-3), so it reads as a button and not as the row's value; red, so no tint.
  expect(modifierOf(button, "buttonStyle").style).toBe("glass");
  expect(modifierOf(button, "buttonBorderShape").shape).toBe("capsule");
  expect(modifiersOf(button).some((m) => m.$type === "tint")).toBe(false);
  expect(modifierOf(button, "accessibilityLabel").label).toBe(
    "Revoke iPhone 17",
  );
  const swipe = nodes(
    nodes(ios, "SwipeActions")[0],
    "SwipeActions.Actions",
  )[0]!;
  const swipeButton = nodes(swipe, "SwiftButton")[0]!;
  expect(swipeButton.props).toMatchObject({
    label: "Revoke",
    role: "destructive",
  });
  call(swipeButton);
  expect(calls).toEqual(["revoke b"]);
  // This phone's row has no swipe: signing out ends it.
  expect(nodes(ios, "SwipeActions")).toHaveLength(1);
  useThemeKind("android");
  const android = devices({}, calls);
  expect(nodes(android, "SwipeActions")).toHaveLength(0);
  // The kit's tonal button, with a visible fill (R3-02).
  const buttons = nodes(android, "FilledTonalButton");
  expect(buttons).toHaveLength(1);
  // The button says Revoke in words, and names the phone for a screen reader.
  expect(text(buttons[0])).toContain("Revoke");
  expect(modifierOf(buttons[0]!, "semantics").contentDescription).toBe(
    "Revoke iPhone 17",
  );
  expect(buttons[0]?.props.enabled).toBe(true);
});

test("devices say when they are being read, could not be read, or are all shown", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    expect(said(devices({ state: "loading", devices: [] }))).toContain(
      "Reading devices…",
    );
    expect(said(devices({ state: "ready", devices: [] }))).toContain(
      "No devices yet.",
    );
    const calls: string[] = [];
    const failed = devices(
      {
        state: "failed",
        failure: "Could not reach the account service. Try again.",
        devices: [],
      },
      calls,
    );
    expect(said(failed)).toContain("Could not reach the account service");
    pressRow(failed, "Try again");
    expect(calls).toEqual(["retry"]);
    expect(said(devices({ footer: "That phone is signed out." }))).toContain(
      "That phone is signed out.",
    );
    const loaded: string[] = [];
    pressRow(
      devices({ more: { loading: false, onLoad: () => loaded.push("more") } }),
      "Show more devices",
    );
    expect(loaded).toEqual(["more"]);
  }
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
  useThemeKind("android");
  const { changes, tree } = notifications({});
  expect(said(tree)).toContain("Notifications");
  expect(said(tree)).toContain("Applies to this phone only.");
  const item = nodes(tree, "ListItem")[0]!;
  (modifierOf(item, "clickable").eventListener as () => void)();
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
  // On iOS the same switch is SwiftUI's Toggle.
  useThemeKind("ios");
  const ios = notifications({});
  const toggle = nodes(ios.tree, "Toggle")[0]!;
  expect(toggle.props.isOn).toBe(true);
  call(toggle, "onIsOnChange", false);
  expect(ios.changes).toEqual([false]);
});

test("until the setting is read the row shows no value: a waiting row, never a switch", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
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
  useThemeKind("ios");
  const calls: string[] = [];
  const tree = systemGroup("not_determined", calls);
  const label = "Turn on notifications. Asks your phone to allow them";
  expect(labels(tree)).toEqual([label]);
  expect(titleColor(tree, "Turn on notifications")).toBe(
    env.theme.tokens.primary,
  );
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
  useThemeKind("ios");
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
    ).toEqual(["chevron.forward"]);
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
    useThemeKind(kind);
    const draws = (muted: string | null) => notifications({ muted }).tree;
    const tree = draws("2");
    expect(labels(tree)).toContain("Muted chats, 2");
    expect(rowOf(tree, "Muted chats, 2").press).toBeUndefined();
    expect(symbols(tree, "mute")).toHaveLength(0);
    expect(said(draws("3+"))).toContain("3+");
    expect(said(draws(null))).not.toContain("Muted chats");
  }
});

test("a Space row says the role and members and opens the Space; the group says what leaving does", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const opened: string[] = [];
    const row = draw(SpaceRowView, {
      name: "Family",
      subtitle: "Owner · 4 members",
      onOpen: () => opened.push("family"),
    });
    pressRow(row, "Family, Owner · 4 members");
    expect(opened).toEqual(["family"]);
    const added: string[] = [];
    const group = draw(SpacesGroup, {
      state: "ready",
      onRetry: noop,
      more: null,
      onNew: () => added.push("new"),
      children: [
        createElement(SpaceRowView, {
          name: "Work",
          subtitle: "Member",
          onOpen: noop,
        }),
      ],
    });
    // Invites show in the app by themselves (C137): there is no code to enter, so no Join a Space row.
    expect(labels(group)).toEqual(["Work, Member", "New Space"]);
    pressRow(group, "New Space");
    expect(added).toEqual(["new"]);
    expect(said(group)).toContain("Spaces");
    expect(said(group)).toContain(
      "Leaving a Space removes its shared memories from this phone.",
    );
    const retried: string[] = [];
    const failed = draw(SpacesGroup, {
      state: "failed",
      onRetry: () => retried.push("retry"),
      more: { loading: false, onLoad: () => retried.push("more") },
      onNew: noop,
      children: [],
    });
    pressRow(failed, "Try again");
    pressRow(failed, "Show more Spaces");
    expect(retried).toEqual(["retry", "more"]);
  }
});

test("storage shows what the cache holds, and Clear is a button at the end of its row that is off while it cannot run", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const cleared: string[] = [];
    const draws = (extra: r<Record<string, unknown>>) =>
      draw(StorageGroup, {
        size: "",
        result: "",
        disabled: false,
        onClear: () => cleared.push("clear"),
        ...extra,
      });
    const tree = draws({});
    expect(said(tree)).toContain("Cached photos and media");
    expect(said(tree)).toContain("They load again when you open them.");
    call(pressable(tree, "Clear cached photos and media"));
    expect(cleared).toEqual(["clear"]);
    const sized = draws({ size: "84.0 MB" });
    expect(said(sized)).toContain("84.0 MB");
    expect(said(sized)).not.toContain("They load again");
    expect(said(draws({ result: "Cleared 4 files, 2.9 MB." }))).toContain(
      "Cleared 4 files, 2.9 MB.",
    );
    expect(
      pressable(draws({ disabled: true }), "Clear cached photos and media")
        .props.disabled,
    ).toBe(true);
  }
});

function privacy(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    passcodeNotice: null,
    status: "",
    deleted: false,
    deleting: false,
    canDelete: true,
    onAsk: () => calls.push("ask"),
    ...extra,
  };
  return { calls, tree: draw(PrivacyGroup, props) };
}

test("Delete account is a destructive row that asks first, and the group says what is erased", () => {
  const label = "Delete account. Asks you to confirm";
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = privacy();
    pressRow(tree, label);
    expect(calls).toEqual(["ask"]);
    expect(said(tree)).toContain(
      "Deleting your account erases your memories and Space data. Your chats stay in WhatsApp, Instagram and Messenger.",
    );
    // There is no password step.
    expect(said(tree).toLowerCase()).not.toContain("password");
    // While its confirmation is read or the deletion runs, the row waits.
    const waiting = privacy({ deleting: true }).tree;
    expect(rowOf(waiting, label).disabled).toBe(true);
    expect(spinners(waiting, kind)).toHaveLength(1);
  }
  useThemeKind("ios");
  expect(titleColor(privacy().tree, "Delete account")).toBe(
    env.theme.tokens.destructive,
  );
});

test("privacy says a deleted account is gone, shows the last answer and the passcode warning, and hides when it has nothing to say", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const deleted = privacy({ deleted: true, canDelete: false }).tree;
    expect(said(deleted)).toContain("Account deleted");
    expect(labels(deleted)).toEqual(["Account deleted"]);
    const status = privacy({
      status: "Not confirmed. Nothing was deleted.",
    }).tree;
    expect(said(status)).toContain("Not confirmed. Nothing was deleted.");
    const warned = privacy({
      passcodeNotice: "This phone has no passcode.",
      canDelete: false,
    }).tree;
    expect(labels(warned)).toEqual([
      "No passcode on this phone, This phone has no passcode.",
    ]);
    expect(privacy({ canDelete: false }).tree).toBeNull();
  }
});

test("the groups sit in one native list: SwiftUI's Form of sections on iOS, a Compose lazy list of Material 3 items on Android, in the order the screen gives", () => {
  const groups = () => [
    createElement(ProfileGroup, {
      view: { kind: "signed_out", onSignIn: noop },
    }),
    createElement(ChatAppsGroup, {
      apps: [],
      caption: "No apps linked.",
      onLink: noop,
      more: null,
      unlinking: false,
    }),
    createElement(DevicesGroup, {
      devices: [],
      state: "ready",
      failure: "",
      onRetry: noop,
      more: null,
      footer: "",
      revoking: false,
    }),
    createElement(StorageGroup, {
      size: "",
      result: "",
      disabled: false,
      onClear: noop,
    }),
  ];
  useThemeKind("ios");
  const ios = draw(FormScreen, { children: groups() });
  expect(nodes(ios, "Form")).toHaveLength(1);
  expect(nodes(ios, "LazyColumn")).toHaveLength(0);
  expect(nodes(ios, "Section").map((section) => section.props.title)).toEqual([
    undefined,
    "Chat apps",
    "Devices",
    "Storage",
  ]);
  // The list scrolls itself, below the route's own bar: no scroll view or drawn header of ours.
  expect(nodes(ios, "ScrollView")).toHaveLength(0);
  useThemeKind("android");
  const android = draw(FormScreen, { children: groups() });
  expect(nodes(android, "LazyColumn")).toHaveLength(1);
  expect(nodes(android, "Form")).toHaveLength(0);
  expect(nodes(android, "Section")).toHaveLength(0);
  expect(nodes(android, "ScrollView")).toHaveLength(0);
  expect(nodes(android, "ListItem").length).toBeGreaterThan(0);
  const all = text(android);
  expect(all.indexOf("Chat apps")).toBeGreaterThan(-1);
  expect(all.indexOf("Chat apps")).toBeLessThan(all.indexOf("Devices"));
  expect(all.indexOf("Devices")).toBeLessThan(all.indexOf("Storage"));
});

test("a row's own button is the kit's small button with its glyph: glass on iOS without combining the row, tonal on Android in the trailing slot", () => {
  const props = {
    title: "Cache",
    subtitle: "84 MB",
    button: {
      label: "Clear",
      accessibilityLabel: "Clear the cache",
      icon: "trash",
      destructive: true,
      onPress: noop,
    },
  };
  useThemeKind("ios");
  const row = draw(FormRow, props);
  const [button] = nodes(row, "SwiftButton");
  expect(button?.props).toMatchObject({ role: "destructive" });
  expect(text(button)).toBe("Clear");
  // Glass (§0 R-3), with its glyph on iOS too (R3-04).
  expect(modifierOf(button!, "buttonStyle").style).toBe("glass");
  expect(nodes(button, "SwiftImage")[0]?.props.systemName).toBe("trash");
  expect(modifierOf(button!, "accessibilityLabel").label).toBe(
    "Clear the cache",
  );
  expect(modifierOf(button!, "disabled").disabled).toBe(false);
  // The text alone is a small target: the button has the 44 pt touch area, and a tap on it presses once.
  expect(modifierOf(button!, "frame")).toMatchObject({
    minWidth: env.theme.size.hit,
    minHeight: env.theme.size.hit,
  });
  expect(env.theme.size.hit).toBe(44);
  expect(modifiersOf(button!).map((modifier) => modifier.$type)).toContain(
    "onTapGesture",
  );
  // The row is not one element, or its button could not be reached.
  expect(modifiersOf(nodes(row, "HStack")[0]!)).toEqual([]);
  const quiet = draw(FormRow, {
    ...props,
    button: { ...props.button, destructive: false, disabled: true },
  });
  expect(nodes(quiet, "SwiftButton")[0]?.props.role).toBeUndefined();
  expect(modifierOf(nodes(quiet, "SwiftButton")[0]!, "disabled").disabled).toBe(
    true,
  );
  // A button that is off takes no tap on its margin either.
  expect(
    modifiersOf(nodes(quiet, "SwiftButton")[0]!).map(
      (modifier) => modifier.$type,
    ),
  ).not.toContain("onTapGesture");
  useThemeKind("android");
  const item = draw(FormRow, props);
  const [clear] = nodes(item, "FilledTonalButton");
  expect(modifierOf(clear!, "semantics").contentDescription).toBe(
    "Clear the cache",
  );
  expect(text(clear)).toContain("Clear");
  expect(
    nodes(nodes(item, "ListItem.TrailingContent")[0], "FilledTonalButton"),
  ).toHaveLength(1);
  expect(nodes(item, "IconButton")).toHaveLength(0);
  const off = draw(FormRow, {
    ...props,
    button: { ...props.button, disabled: true },
  });
  expect(nodes(off, "FilledTonalButton")[0]?.props.enabled).toBe(false);
});
