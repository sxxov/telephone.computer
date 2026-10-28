import { expect, test } from "bun:test";
import "./ui.support";
import {
  call,
  formRows,
  placeholderLabels,
  pressRow,
  rowOf,
  said,
} from "./space-native.support";
import { feature } from "./chats.support";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  logos,
  type Node,
} from "./ui.support";

// The Settings screen's groups (ui.md 3.10) on the UI kit's native form
// (C132): a SwiftUI `Form` on iOS and Material 3 list items on Android. Each
// group's rows, what each row says and does, and the button a row that is not
// itself a button gets. The groups are render-only; the hooks in
// `settings-account.ts` and `settings-phone.ts` feed them (the questions they
// ask and the account's top are in settings-native.unit.test.ts; the
// Notifications section is in settings-icons.unit.test.ts). How a kit row,
// button or paged section draws is the kit's own tests'
// (ui-kit-form-rows.unit.test.ts).

const dir = "account/components/settings";
const AccountGroup = await feature(`${dir}/AccountGroup.tsx`, "AccountGroup");
const ChatAppsGroup = await feature(
  `${dir}/ChatAppsGroup.tsx`,
  "ChatAppsGroup",
);
const DevicesGroup = await feature(`${dir}/DevicesGroup.tsx`, "DevicesGroup");
const SpacesGroup = await feature(`${dir}/SpacesGroup.tsx`, "SpacesGroup");
const SpaceRowView = await feature(`${dir}/SpacesGroup.tsx`, "SpaceRowView");
const StorageGroup = await feature(`${dir}/StorageGroup.tsx`, "StorageGroup");
const PrivacyGroup = await feature(`${dir}/PrivacyGroup.tsx`, "PrivacyGroup");
const FormScreen = await load("screens/FormScreen.tsx", "FormScreen");
const { ICONS } =
  await import("../../../packages/client/messenger/src/ui/icons");

const noop = () => undefined;
const KINDS = ["ios", "android"] as const;
type Kind = (typeof KINDS)[number];

/** Draws as this platform: the theme and what React Native says of the system. */
function onPlatform(kind: Kind) {
  useThemeKind(kind);
  env.system.os = kind;
}

const labels = (tree: unknown) => formRows(tree).map((row) => row.label);
/** The colour a row's title is drawn in: iOS's text colour, Android's list item content colour. */
const titleInk = (tree: unknown, title: string, kind: Kind) =>
  kind === "ios"
    ? modifiersOf(
        nodes(tree, "SwiftText").find((node) => text(node) === title)!,
      ).find((modifier) => modifier.$type === "foregroundStyle")?.style
    : (nodes(tree, "ListItem")[0]?.props.colors as { contentColor: unknown })
        .contentColor;
/** The spinner of a wait, as each platform draws it. */
const spinners = (tree: unknown, kind: Kind) =>
  nodes(tree, kind === "ios" ? "ProgressView" : "LoadingIndicator");

/** What a paged section reads of `usePagedRead`'s result. */
function read(overrides: r<Record<string, unknown>> = {}) {
  return {
    items: [] as unknown[],
    state: "ready",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: noop,
    retry: noop,
    ...overrides,
  };
}

/** The reads-on of a paged list as the platform draws them: iOS as the last row appears, Android by a row. */
const appearances = (tree: unknown) =>
  everyNode(tree)
    .flatMap((node) => modifiersOf(node))
    .filter((modifier) => modifier.$type === "onAppear")
    .map(
      (modifier) =>
        (modifier as unknown as { eventListener: () => void }).eventListener,
    );

const account = (view: r<Record<string, unknown>>) =>
  draw(AccountGroup, { view });

test("a signed-in account's row is Sign out, a destructive row that waits while it runs, and says when the API did not answer", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const calls: string[] = [];
    const tree = account({
      kind: "signed_in",
      signingOut: false,
      signOutFailed: false,
      onSignOut: () => calls.push("sign out"),
    });
    expect(labels(tree)).toEqual(["Sign out"]);
    pressRow(tree, "Sign out");
    expect(calls).toEqual(["sign out"]);
    // Red on iOS, where Apple's account page draws it so; the primary tone on Android, so it is never a second red
    // action of the same weight as Delete account (AD0-98).
    expect(titleInk(tree, "Sign out", kind)).toBe(
      kind === "ios"
        ? env.theme.color.status.destructive
        : env.theme.color.text.primary,
    );
    // The name, the provider and the avatar are the form's profile, not a row (settings-native.unit.test.ts).
    expect(said(tree)).not.toContain("Signed in with");
    // While it runs the row waits.
    const busy = account({
      kind: "signed_in",
      signingOut: true,
      signOutFailed: false,
      onSignOut: noop,
    });
    expect(rowOf(busy, "Sign out").disabled).toBe(true);
    expect(spinners(busy, kind)).toHaveLength(1);
    expect(
      said(
        account({
          kind: "signed_in",
          signingOut: false,
          signOutFailed: true,
          onSignOut: noop,
        }),
      ),
    ).toContain("this phone is signed out");
  }
});

test("without a signed-in account the top says why, and offers the way on", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const calls: string[] = [];
    expect(said(account({ kind: "checking" }))).toContain(
      "Checking your account…",
    );
    expect(said(account({ kind: "unconfigured" }))).toContain("not set up");
    const failed = account({
      kind: "failed",
      onRetry: () => calls.push("retry"),
    });
    expect(said(failed)).toContain("Could not read your account.");
    pressRow(failed, "Try again");
    const out = account({
      kind: "signed_out",
      onSignIn: () => calls.push("in"),
    });
    expect(said(out)).toContain("create Spaces");
    pressRow(out, "Sign in");
    const old = account({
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
  detailPending: false,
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
  paging: r<Record<string, unknown>> = {},
) {
  return draw(ChatAppsGroup, {
    read: read({ items: apps, ...paging }),
    caption: "3 apps linked. Your logins stay on this phone.",
    onLink: () => calls.push("link"),
    unlinking: false,
    ...extra,
  });
}

test("each linked app is a row marked Linked that asks before unlinking, and Link a chat app goes on to linking", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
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
    // Each linked app is shown by its real logo (C137); the swipe to unlink is gone, the tap asks.
    expect(logos(tree)).toEqual([
      "whatsapp",
      "instagram",
      "facebook_messenger",
    ]);
    expect(nodes(tree, "SwipeActions")).toHaveLength(0);
  }
});

test("only the row that opens a page has the disclosure chevron: a linked app's row is not a link", () => {
  onPlatform("ios");
  const tree = chatApps([]);
  expect(
    nodes(tree, "SwiftImage").map((image) => image.props.systemName),
  ).toEqual([ICONS.forward.ios]);
  expect(nodes(chatApps([], {}, []), "SwiftImage")).toHaveLength(1);
});

test("a linked app's row names its account, and says when its source holds it back or asks something", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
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
        {
          ...app("Messenger", "facebook_messenger", calls),
          notice: "warning",
        },
      ],
    );
    expect(labels(tree).slice(0, 3)).toEqual([
      "WhatsApp, +60 12-345 6789, Linked. Asks before unlinking WhatsApp",
      "Instagram, @aisha.rahman, Paused. Asks before unlinking Instagram",
      "Messenger, Needs attention. Asks before unlinking Messenger",
    ]);
    // The account line is under the name, and the state is the row's value.
    const words = said(tree);
    for (const line of ["+60 12-345 6789", "@aisha.rahman", "Paused"])
      expect(words).toContain(line);
    expect(words).toContain("WhatsApp banned this account.");
  }
});

test("a linked app whose account is still being read has the kit's pending subtitle, so its row is the same height when the number arrives (OWN-6)", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const calls: string[] = [];
    // Whether the row's subtitle is the kit's pending slot (a line of ink under its own shimmer, never words).
    const pending = (tree: unknown) => {
      const types = everyNode(
        rowOf(tree, "WhatsApp, Linked. Asks before unlinking WhatsApp").node,
      ).map((node: r<Node>) => String(node.type));
      // iOS draws the line's ink under the shimmer's animated view; Android's row has a supporting-content slot only for it.
      return types.includes(
        kind === "android" ? "ListItem.SupportingContent" : "Animated.View",
      );
    };
    const waiting = chatApps(calls, {}, [
      { ...app("WhatsApp", "whatsapp", calls), detailPending: true },
    ]);
    // A line of ink, never a missing one: the row is two lines from the first frame.
    expect(pending(waiting)).toBe(true);
    const none = chatApps(calls, {}, [app("WhatsApp", "whatsapp", calls)]);
    expect(pending(none)).toBe(false);
  }
});

test("while an unlink runs the apps wait, and more accounts are read on as the list asks", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const loaded: string[] = [];
    const busy = chatApps([], { unlinking: true });
    expect(
      rowOf(busy, "WhatsApp, Linked. Asks before unlinking WhatsApp").disabled,
    ).toBe(true);
    // Linking another app is not an unlink.
    expect(rowOf(busy, "Link a chat app").disabled).toBe(false);
    const more = chatApps([], {}, undefined, {
      hasMore: true,
      loadMore: () => loaded.push("more"),
    });
    if (kind === "android") pressRow(more, "Show more apps");
    // iOS reads on as the last row appears.
    else appearances(more).forEach((appear) => appear());
    expect(loaded).toEqual(["more"]);
    const reading = chatApps([], {}, [], { state: "pending" });
    expect(said(reading)).not.toContain("Reading apps…");
    expect(placeholderLabels(reading)).toEqual(["Loading chat apps"]);
    expect(spinners(reading, kind)).toHaveLength(0);
    // No app yet: it says so, and still offers to link one.
    const empty = chatApps([], {}, [], { state: "empty" });
    expect(said(empty)).toContain("No chat apps linked yet.");
    expect(labels(empty)).toContain("Link a chat app");
  }
});

function devices(
  extra: r<Record<string, unknown>> = {},
  calls: wr<string[]> = [],
  paging: r<Record<string, unknown>> = {},
) {
  return draw(DevicesGroup, {
    read: read({
      items: [
        {
          key: "a",
          title: "This phone",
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
      retry: () => calls.push("retry"),
      ...paging,
    }),
    footer: "",
    revoking: false,
    ...extra,
  });
}

test("this phone says it is this device and has no revoke; another phone shows its model, when it was last active, and a Revoke button", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const calls: string[] = [];
    const tree = devices({}, calls);
    // The words of each row: its title, then what is under it.
    const words = nodes(tree, kind === "ios" ? "SwiftText" : "ComposeText").map(
      // The last words of a row's supporting text are tied with no-break spaces (AD3-3).
      (node) => text(node).replaceAll("\u00A0", " "),
    );
    expect(words).toEqual(
      expect.arrayContaining([
        "This phone",
        "This device",
        "iPhone 17",
        "Last active 2h ago",
      ]),
    );
    expect(() => pressable(tree, "Revoke This phone")).toThrow();
    const button = pressable(tree, "Revoke iPhone 17");
    expect(button.props.disabled).toBe(false);
    call(button);
    expect(calls).toEqual(["revoke b"]);
    // The row itself takes no tap: only its button revokes, and it asks first (the swipe is gone).
    expect(nodes(tree, "SwipeActions")).toHaveLength(0);
    // While a revoke runs the button waits.
    expect(
      pressable(devices({ revoking: true }), "Revoke iPhone 17").props.disabled,
    ).toBe(true);
  }
});

test("Revoke is a destructive button that says Revoke in words and names the phone for a screen reader", () => {
  onPlatform("ios");
  const ios = nodes(devices(), "SwiftButton").find(
    (node) => node.props.role === "destructive",
  )!;
  expect(text(ios)).toBe("Revoke");
  expect(modifierOf(ios, "accessibilityLabel").label).toBe("Revoke iPhone 17");
  onPlatform("android");
  const buttons = nodes(devices(), "ButtonView");
  expect(buttons).toHaveLength(1);
  expect(buttons[0]?.props).toMatchObject({
    label: "Revoke",
    // In a row the button is the extra-small tonal one: a flat fill with no stroke (C145, T6), the red wash for a loss.
    variant: "tonal",
    size: "xsmall",
    description: "Revoke iPhone 17",
    containerColor: env.theme.color.status.destructiveWash,
    contentColor: env.theme.color.status.destructive,
  });
});

test("devices say when they are being read, could not be read, or are all shown", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const none = { items: [] };
    // This phone is real from the first frame, with no server read; no other phone has a placeholder the account may not
    // have (none the first time a group is drawn), and none is not an empty group (C146).
    const pending = devices({}, [], { ...none, state: "pending" });
    expect(said(pending)).toContain("This phone");
    expect(said(pending)).toContain("This device");
    expect(placeholderLabels(pending)).toEqual([]);
    const alone = devices({}, [], { ...none, state: "empty" });
    expect(said(alone)).toContain("This phone");
    expect(said(alone)).not.toContain("No devices yet.");
    const calls: string[] = [];
    const failed = devices(
      { footer: "Could not reach the account service. Try again." },
      calls,
      { ...none, state: "failed", failed: true },
    );
    expect(said(failed)).toContain("Could not read devices.");
    expect(said(failed)).toContain("Could not reach the account service");
    call(pressable(failed, "Try again"));
    expect(calls).toEqual(["retry"]);
    expect(said(devices({ footer: "That phone is signed out." }))).toContain(
      "That phone is signed out.",
    );
    const loaded: string[] = [];
    const more = devices({}, [], {
      hasMore: true,
      loadMore: () => loaded.push("more"),
    });
    if (kind === "android") pressRow(more, "Show more devices");
    else appearances(more).forEach((appear) => appear());
    expect(loaded).toEqual(["more"]);
  }
});

const spaceItem = (name: string, subtitle: string, opened: wr<string[]>) =>
  createElement(SpaceRowView, {
    key: name,
    name,
    subtitle,
    onOpen: () => opened.push(name),
  });

test("a Space row says the role and members and opens the Space; the group says what leaving does", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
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
      read: read({ items: [{ groupId: "w", name: "Work" }] }),
      // A Space's row reads its own member count, so the group takes a component for it.
      space: (space: r<{ name: string }>) =>
        spaceItem(space.name, "Member", opened),
      onNew: () => added.push("new"),
    });
    // Invites show in the app by themselves (C137): there is no code to enter, so no Join a Space row.
    expect(labels(group)).toEqual(["Work, Member", "New Space"]);
    pressRow(group, "Work, Member");
    pressRow(group, "New Space");
    expect(opened).toEqual(["family", "Work"]);
    expect(added).toEqual(["new"]);
    expect(said(group)).toContain("Spaces");
    expect(said(group)).toContain(
      "Leaving a Space removes its shared memories from this phone.",
    );
  }
});

test("Spaces say when they are being read, could not be read, or have more, and still offer a new one", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const events: string[] = [];
    const draws = (paging: r<Record<string, unknown>>) =>
      draw(SpacesGroup, {
        read: read({
          retry: () => events.push("retry"),
          loadMore: () => events.push("more"),
          ...paging,
        }),
        space: () => spaceItem("Work", "Member", []),
        onNew: () => events.push("new"),
      });
    const failed = draws({ state: "failed", failed: true });
    expect(said(failed)).toContain("Could not read Spaces.");
    call(pressable(failed, "Try again"));
    pressRow(failed, "New Space");
    expect(placeholderLabels(draws({ state: "pending" }))).toEqual([
      "Loading Spaces",
    ]);
    expect(said(draws({ state: "empty" }))).toContain("No Spaces yet.");
    const more = draws({ items: [{ groupId: "w" }], hasMore: true });
    if (kind === "android") pressRow(more, "Show more Spaces");
    else appearances(more).forEach((appear) => appear());
    expect(events).toEqual(["retry", "new", "more"]);
  }
});

test("storage shows what the cache holds, and Clear is a destructive button with the trash glyph at the end of its row that is off while it cannot run", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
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
    expect(said(tree)).toContain("Photos and media");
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
    // R3-58: the word Clear, red, with the trash glyph before it.
    if (kind === "ios") {
      const [button] = nodes(tree, "SwiftButton");
      expect(button?.props.role).toBe("destructive");
      expect(text(button)).toBe("Clear");
      expect(nodes(button, "SwiftImage")[0]?.props.systemName).toBe(
        ICONS.trash.ios,
      );
    } else {
      expect(nodes(tree, "ButtonView")[0]?.props.label).toBe("Clear");
    }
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
    onPlatform(kind);
    const { calls, tree } = privacy();
    pressRow(tree, label);
    expect(calls).toEqual(["ask"]);
    expect(said(tree)).toContain(
      "Deleting your account erases your memories and Space data. Your chats stay in WhatsApp, Instagram and Messenger.",
    );
    // There is no password step.
    expect(said(tree).toLowerCase()).not.toContain("password");
    expect(titleInk(tree, "Delete account", kind)).toBe(
      env.theme.color.status.destructive,
    );
    // While its confirmation is read or the deletion runs, the row waits.
    const waiting = privacy({ deleting: true }).tree;
    expect(rowOf(waiting, label).disabled).toBe(true);
    expect(spinners(waiting, kind)).toHaveLength(1);
  }
});

test("privacy says a deleted account is gone, shows the last answer and the passcode warning, and hides when it has nothing to say", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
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

test("the groups sit in one native list in the order the screen gives: SwiftUI's Form of sections on iOS, a Compose lazy list of Material 3 items on Android", () => {
  const groups = () => [
    createElement(AccountGroup, {
      view: { kind: "signed_out", onSignIn: noop },
    }),
    createElement(ChatAppsGroup, {
      read: read(),
      caption: "No apps linked.",
      onLink: noop,
      unlinking: false,
    }),
    createElement(DevicesGroup, { read: read(), footer: "", revoking: false }),
    createElement(StorageGroup, {
      size: "",
      result: "",
      disabled: false,
      onClear: noop,
    }),
  ];
  onPlatform("ios");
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
  onPlatform("android");
  const android = draw(FormScreen, { children: groups() });
  expect(nodes(android, "LazyColumn")).toHaveLength(1);
  expect(nodes(android, "Form")).toHaveLength(0);
  expect(nodes(android, "ScrollView")).toHaveLength(0);
  expect(nodes(android, "ListItem").length).toBeGreaterThan(0);
  const all = text(android);
  expect(all.indexOf("Chat apps")).toBeGreaterThan(-1);
  expect(all.indexOf("Chat apps")).toBeLessThan(all.indexOf("Devices"));
  expect(all.indexOf("Devices")).toBeLessThan(all.indexOf("Storage"));
  onPlatform("ios");
});
