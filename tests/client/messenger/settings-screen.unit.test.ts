import { expect, test } from "bun:test";
import {
  decorations,
  draw,
  load,
  nodes,
  pressable,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
} from "./ui.support";

// The Settings screen's groups (UI-09, ui.md 3.10): each row's action, and the
// confirmation behind each action that cannot be undone. The views are
// render-only; the screen's hooks feed them.

const dir = "../features/account/components/settings";
const ProfileGroup = await load(`${dir}/ProfileGroup.tsx`, "ProfileGroup");
const ChatAppsGroup = await load(`${dir}/ChatAppsGroup.tsx`, "ChatAppsGroup");
const DevicesGroup = await load(`${dir}/DevicesGroup.tsx`, "DevicesGroup");
const NotificationsGroup = await load(
  `${dir}/NotificationsGroup.tsx`,
  "NotificationsGroup",
);
const SpacesGroup = await load(`${dir}/SpacesGroup.tsx`, "SpacesGroup");
const SpaceRowView = await load(`${dir}/SpacesGroup.tsx`, "SpaceRowView");
const SpaceDialogs = await load(`${dir}/SpaceDialogs.tsx`, "SpaceDialogs");
const StorageGroup = await load(`${dir}/StorageGroup.tsx`, "StorageGroup");
const PrivacyGroup = await load(`${dir}/PrivacyGroup.tsx`, "PrivacyGroup");

const noop = () => undefined;
const call = (node: r<Node>, prop = "onPress", ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);

function profile(extra: r<Record<string, unknown>>) {
  const calls: string[] = [];
  const view = {
    kind: "signed_in",
    signedIn: "Signed in with Apple",
    seed: "user-1",
    signingOut: false,
    signOutFailed: false,
    onSignOut: () => calls.push("sign out"),
    ...extra,
  };
  return { calls, tree: draw(ProfileGroup, { view }) };
}

test("the profile row says how the person signed in, never an email, and Sign out signs out", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = profile({});
  expect(text(tree)).toContain("Your account");
  expect(text(tree)).toContain("Signed in with Apple");
  expect(text(tree)).not.toContain("@");
  expect(nodes(tree, "Lucide:User")).toHaveLength(1);
  call(pressable(tree, "Sign out"));
  expect(calls).toEqual(["sign out"]);
  expect(touchHeight(pressable(tree, "Sign out"))).toBeGreaterThanOrEqual(44);
  const busy = profile({ signingOut: true }).tree;
  expect(pressable(busy, "Sign out").props.disabled).toBe(true);
  const failed = profile({ signOutFailed: true }).tree;
  expect(text(failed)).toContain("this phone is signed out");
});

test("without a signed-in account the top says why, and offers the way on", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const draws = (view: r<Record<string, unknown>>) =>
    draw(ProfileGroup, { view });
  expect(text(draws({ kind: "checking" }))).toBe("Checking your account…");
  expect(text(draws({ kind: "unconfigured" }))).toContain("not set up");
  const failed = draws({ kind: "failed", onRetry: () => calls.push("retry") });
  call(pressable(failed, "Try again"));
  const out = draws({ kind: "signed_out", onSignIn: () => calls.push("in") });
  expect(text(out)).toContain("create Spaces");
  call(pressable(out, "Sign in"));
  const old = draws({
    kind: "upgrade_required",
    onUpdate: () => calls.push("update"),
  });
  call(pressable(old, "Update the app to use your account"));
  expect(calls).toEqual(["retry", "in", "update"]);
});

const app = (name: string, network: string, calls: wr<string[]>) => ({
  key: `${network}:1`,
  network,
  name,
  onAsk: () => calls.push(`ask ${name}`),
});

function chatApps(extra: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const props = {
    apps: [
      app("WhatsApp", "whatsapp", calls),
      app("Instagram", "instagram", calls),
      app("Messenger", "facebook_messenger", calls),
    ],
    caption: "3 apps linked. Your logins stay on this phone.",
    onLink: () => calls.push("link"),
    more: null,
    asking: null,
    unlinking: false,
    onConfirmUnlink: () => calls.push("unlink"),
    onCancel: () => calls.push("cancel"),
    ...extra,
  };
  return { calls, tree: draw(ChatAppsGroup, props) };
}

test("each linked app is a row marked Linked that asks before unlinking, and Link a chat app goes on to linking", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = chatApps();
  expect(text(tree)).toContain("Chat apps");
  expect(text(tree)).toContain(
    "3 apps linked. Your logins stay on this phone.",
  );
  for (const name of ["WhatsApp", "Instagram", "Messenger"]) {
    const row = pressable(tree, `${name}, Linked`);
    expect(row.props.accessibilityHint).toBe(`Asks before unlinking ${name}`);
    call(row);
  }
  call(pressable(tree, "Link a chat app"));
  expect(calls).toEqual([
    "ask WhatsApp",
    "ask Instagram",
    "ask Messenger",
    "link",
  ]);
  // Nothing is asked until a row is pressed.
  expect(nodes(tree, "Modal")[0]?.props.visible).toBe(false);
  expect(nodes(tree, "Lucide:MessageCircle")).toHaveLength(1);
});

test("unlinking is confirmed first: the sheet names the app, and Unlink or Cancel decide", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = chatApps({ asking: "Instagram" });
  expect(nodes(tree, "Modal")[0]?.props.visible).toBe(true);
  expect(text(tree)).toContain("Unlink Instagram?");
  expect(text(tree)).toContain("this phone erases its chats and sign-in");
  expect(text(tree)).toContain("Your memories stay");
  call(pressable(tree, "Unlink"));
  call(pressable(tree, "Cancel"));
  expect(calls).toEqual(["unlink", "cancel"]);
  const busy = chatApps({ asking: "Instagram", unlinking: true }).tree;
  expect(pressable(busy, "Unlink").props.disabled).toBe(true);
});

test("more accounts are read on request", () => {
  useThemeKind("ios-glass");
  const loaded: string[] = [];
  const { tree } = chatApps({
    more: { loading: false, onLoad: () => loaded.push("more") },
  });
  call(pressable(tree, "Show more apps"));
  expect(loaded).toEqual(["more"]);
  const reading = chatApps({ more: { loading: true, onLoad: noop } }).tree;
  expect(pressable(reading, "Reading apps…").props.disabled).toBe(true);
});

function devices(extra: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const props = {
    devices: [
      { key: "a", title: "This phone", current: true, onRevoke: noop },
      {
        key: "b",
        title: "Phone added 4 Oct 2026",
        current: false,
        onRevoke: () => calls.push("revoke b"),
      },
    ],
    state: "ready",
    failure: "",
    onRetry: () => calls.push("retry"),
    more: null,
    footer: "",
    asking: null,
    revoking: false,
    onConfirmRevoke: () => calls.push("confirm"),
    onCancel: () => calls.push("cancel"),
    ...extra,
  };
  return { calls, tree: draw(DevicesGroup, props) };
}

test("this phone shows a chip and no revoke, and every other phone has a Revoke that asks first", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = devices();
  expect(text(tree)).toContain("This phoneThis device");
  const labels = nodes(tree, "Pressable").map(
    (node) => node.props.accessibilityLabel,
  );
  expect(labels).toContain("Revoke Phone added 4 Oct 2026");
  expect(labels).not.toContain("Revoke This phone");
  call(pressable(tree, "Revoke Phone added 4 Oct 2026"));
  expect(calls).toEqual(["revoke b"]);
  expect(nodes(tree, "Modal")[0]?.props.visible).toBe(false);
});

test("a revoke is confirmed: the sheet asks about that phone, and Revoke or Cancel decide", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = devices({
    asking: "Revoke the phone added 4 Oct 2026?",
  });
  expect(text(tree)).toContain("Revoke the phone added 4 Oct 2026?");
  expect(text(tree)).toContain("It will be signed out of your account.");
  call(pressable(tree, "Revoke"));
  call(pressable(tree, "Cancel"));
  expect(calls).toEqual(["confirm", "cancel"]);
  const busy = devices({ asking: "Revoke?", revoking: true }).tree;
  expect(pressable(busy, "Revoke").props.disabled).toBe(true);
});

test("devices say when they are being read, could not be read, or are all shown", () => {
  useThemeKind("ios-glass");
  expect(text(devices({ state: "loading", devices: [] }).tree)).toContain(
    "Reading devices…",
  );
  const failed = devices({
    state: "failed",
    failure: "Could not reach the account service. Try again.",
    devices: [],
  });
  expect(text(failed.tree)).toContain("Could not reach the account service");
  call(pressable(failed.tree, "Try again"));
  expect(failed.calls).toEqual(["retry"]);
  expect(text(devices({ footer: "That phone is signed out." }).tree)).toContain(
    "That phone is signed out.",
  );
  const loaded: string[] = [];
  const more = devices({
    more: { loading: false, onLoad: () => loaded.push("more") },
  });
  call(pressable(more.tree, "Show more devices"));
  expect(loaded).toEqual(["more"]);
});

test("the preview switch is this phone's, on by default, off while it is read or saved", () => {
  useThemeKind("android");
  const changes: boolean[] = [];
  const draws = (extra: r<Record<string, unknown>>) =>
    draw(NotificationsGroup, {
      previews: true,
      saving: false,
      caption:
        "Applies to this phone only. Your lock-screen settings still apply.",
      onChange: (value: boolean) => changes.push(value),
      ...extra,
    });
  const tree = draws({});
  expect(text(tree)).toContain("Notifications");
  expect(text(tree)).toContain("Applies to this phone only.");
  const [native] = nodes(tree, "Switch");
  expect(native?.props).toMatchObject({
    label: "Show sender and message preview",
    value: true,
    disabled: false,
  });
  call(native!, "onValueChange");
  expect(
    nodes(draws({ previews: undefined }), "Switch")[0]?.props,
  ).toMatchObject({
    value: true,
    disabled: true,
  });
  expect(nodes(draws({ saving: true }), "Switch")[0]?.props.disabled).toBe(
    true,
  );
  expect(nodes(draws({ previews: false }), "Switch")[0]?.props.value).toBe(
    false,
  );
});

test("a Space row says the role and members and opens the Space; the group says what leaving does", () => {
  useThemeKind("ios-glass");
  const opened: string[] = [];
  const row = draw(SpaceRowView, {
    name: "Family",
    subtitle: "Owner · 4 members",
    onOpen: () => opened.push("family"),
  });
  const button = pressable(row, "Family, Owner · 4 members");
  expect(nodes(row, "Lucide:ChevronRight")).toHaveLength(1);
  call(button);
  expect(opened).toEqual(["family"]);
  const added: string[] = [];
  const group = draw(SpacesGroup, {
    state: "ready",
    onRetry: noop,
    more: null,
    onNew: () => added.push("new"),
    onJoin: () => added.push("join"),
    children: [],
  });
  call(pressable(group, "New Space"));
  call(pressable(group, "Join a Space"));
  expect(added).toEqual(["new", "join"]);
  expect(text(group)).toContain("Spaces");
  expect(text(group)).toContain(
    "Leaving a Space removes its shared memories from this phone.",
  );
  const retried: string[] = [];
  const failed = draw(SpacesGroup, {
    state: "failed",
    onRetry: () => retried.push("retry"),
    more: { loading: false, onLoad: () => retried.push("more") },
    onNew: noop,
    onJoin: noop,
    children: [],
  });
  call(pressable(failed, "Try again"));
  call(pressable(failed, "Show more Spaces"));
  expect(retried).toEqual(["retry", "more"]);
});

function dialogs(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    open: "new",
    name: "Family",
    onName: (name: string) => calls.push(`name ${name}`),
    code: "K7Q2",
    onCode: (code: string) => calls.push(`code ${code}`),
    pendingName: null,
    status: "",
    busy: false,
    onCreate: () => calls.push("create"),
    onJoin: () => calls.push("join"),
    onCancel: () => calls.push("cancel"),
    ...extra,
  };
  return { calls, tree: draw(SpaceDialogs, props) };
}

const open = (tree: unknown, index: number) =>
  nodes(tree, "Modal")[index]?.props.visible;

test("New Space asks for a name and creates; it can be cancelled", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = dialogs();
  expect([open(tree, 0), open(tree, 1)]).toEqual([true, false]);
  expect(text(tree)).toContain("New Space");
  expect(text(tree)).toContain("Choose a name for your Space.");
  const [field] = nodes(nodes(tree, "Modal")[0], "TextInput");
  expect(field?.props).toMatchObject({
    accessibilityLabel: "Space name",
    value: "Family",
    autoCapitalize: "words",
  });
  call(field!, "onChangeText", "Fam");
  call(pressable(nodes(tree, "Modal")[0], "Create"));
  call(pressable(nodes(tree, "Modal")[0], "Cancel"));
  expect(calls).toEqual(["name Fam", "create", "cancel"]);
  const blank = dialogs({ name: "  " }).tree;
  expect(pressable(nodes(blank, "Modal")[0], "Create").props.disabled).toBe(
    true,
  );
  const busy = dialogs({ busy: true }).tree;
  expect(pressable(nodes(busy, "Modal")[0], "Create").props.disabled).toBe(
    true,
  );
});

test("a creation that was not confirmed is tried again with its own name, and the answer is shown", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = dialogs({
    pendingName: "Family",
    name: "",
    status: "The group service is busy. Try again shortly.",
  });
  const modal = nodes(tree, "Modal")[0];
  expect(text(modal)).toContain("Creating “Family” was not confirmed");
  expect(text(modal)).toContain("only one Space is made");
  expect(text(modal)).toContain("The group service is busy.");
  expect(nodes(modal, "TextInput")).toHaveLength(0);
  call(pressable(modal, "Try again"));
  expect(calls).toEqual(["create"]);
});

test("Join a Space takes the invitation code and joins, and says why a code did not work", () => {
  useThemeKind("android");
  const { calls, tree } = dialogs({ open: "join" });
  expect([open(tree, 0), open(tree, 1)]).toEqual([false, true]);
  const modal = nodes(tree, "Modal")[1];
  expect(text(modal)).toContain("Join a Space");
  expect(text(modal)).toContain("Enter the invitation code a member sent you.");
  expect(nodes(modal, "TextInput")[0]?.props).toMatchObject({
    accessibilityLabel: "Invitation code",
    value: "K7Q2",
    autoCapitalize: "none",
  });
  call(pressable(modal, "Join"));
  call(pressable(modal, "Cancel"));
  expect(calls).toEqual(["join", "cancel"]);
  const refused = dialogs({
    open: "join",
    status: "This code is not for your account, or it has expired.",
  }).tree;
  expect(text(nodes(refused, "Modal")[1])).toContain("has expired");
  const empty = dialogs({ open: "join", code: "" }).tree;
  expect(pressable(nodes(empty, "Modal")[1], "Join").props.disabled).toBe(true);
});

test("Clear empties the cached photos and media, and says what it freed", () => {
  useThemeKind("ios-glass");
  const cleared: string[] = [];
  const draws = (extra: r<Record<string, unknown>>) =>
    draw(StorageGroup, {
      result: "",
      disabled: false,
      onClear: () => cleared.push("clear"),
      ...extra,
    });
  const tree = draws({});
  expect(text(tree)).toContain("Cached photos and media");
  call(pressable(tree, "Clear cached photos and media"));
  expect(cleared).toEqual(["clear"]);
  expect(text(draws({ result: "Cleared 4 files, 2.9 MB." }))).toContain(
    "Cleared 4 files, 2.9 MB.",
  );
  expect(
    pressable(draws({ disabled: true }), "Clear cached photos and media").props
      .disabled,
  ).toBe(true);
});

function privacy(extra: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const props = {
    passcodeNotice: null,
    status: "",
    deleted: false,
    deleting: false,
    canDelete: true,
    asking: false,
    providers: ["apple"],
    onAsk: () => calls.push("ask"),
    onConfirm: (provider: string) => calls.push(`confirm ${provider}`),
    onCancel: () => calls.push("cancel"),
    ...extra,
  };
  return { calls, tree: draw(PrivacyGroup, props) };
}

test("Delete account is destructive and asks first; the sheet names what is erased and confirms with the provider", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = privacy();
  const row = pressable(tree, "Delete account");
  expect(styleOf(nodes(row, "Text")[0]!).color).toBe("#CC0014");
  call(row);
  expect(calls).toEqual(["ask"]);
  expect(text(tree)).toContain(
    "Deleting your account erases your memories and Space data. Your chats stay in WhatsApp, Instagram and Messenger.",
  );
  expect(nodes(tree, "Modal")[0]?.props.visible).toBe(false);
  const asking = privacy({ asking: true });
  expect(nodes(asking.tree, "Modal")[0]?.props.visible).toBe(true);
  expect(text(asking.tree)).toContain("Delete account?");
  expect(text(asking.tree)).toContain(
    "Your account and the memories you own will be erased. This can't be undone.",
  );
  call(pressable(asking.tree, "Confirm with Apple"));
  call(pressable(asking.tree, "Cancel"));
  expect(asking.calls).toEqual(["confirm apple", "cancel"]);
  // There is no password step.
  expect(text(asking.tree).toLowerCase()).not.toContain("password");
});

test("where the phone can confirm with Google too, both are offered; with neither, the sheet says so", () => {
  useThemeKind("android");
  const both = privacy({ asking: true, providers: ["apple", "google"] });
  call(pressable(both.tree, "Confirm with Google"));
  expect(both.calls).toEqual(["confirm google"]);
  expect(pressable(both.tree, "Confirm with Apple")).toBeDefined();
  const none = privacy({ asking: true, providers: [] });
  expect(text(none.tree)).toContain("cannot be deleted here");
  expect(
    nodes(nodes(none.tree, "Modal")[0], "Pressable").map(
      (node) => node.props.accessibilityLabel,
    ),
  ).toEqual(["Dismiss Delete account?", "Cancel"]);
});

test("privacy says a deleted account is gone, shows the last answer and the passcode warning, and hides when it has nothing to say", () => {
  useThemeKind("ios-glass");
  const deleted = privacy({ deleted: true, canDelete: false }).tree;
  expect(text(deleted)).toContain("Account deleted");
  expect(() => pressable(deleted, "Delete account")).toThrow();
  const status = privacy({
    status: "Not confirmed. Nothing was deleted.",
  }).tree;
  expect(text(status)).toContain("Not confirmed. Nothing was deleted.");
  const warned = privacy({
    passcodeNotice: "This phone has no passcode.",
    canDelete: false,
  }).tree;
  expect(text(warned)).toContain("No passcode on this phone");
  expect(
    draw(PrivacyGroup, { ...privacyProps(), canDelete: false }),
  ).toBeNull();
});

function privacyProps() {
  return {
    passcodeNotice: null,
    status: "",
    deleted: false,
    deleting: false,
    canDelete: true,
    asking: false,
    providers: [],
    onAsk: noop,
    onConfirm: noop,
    onCancel: noop,
  };
}

test("every group is built from the primitives on both platforms, with no shadow or border", () => {
  for (const kind of ["ios-glass", "ios-opaque", "android"] as const) {
    useThemeKind(kind);
    const trees = [
      profile({}).tree,
      chatApps({ asking: "WhatsApp" }).tree,
      devices({ asking: "Revoke?" }).tree,
      draw(StorageGroup, { result: "", disabled: false, onClear: noop }),
      privacy({ asking: true }).tree,
    ];
    for (const tree of trees) expect(decorations(tree)).toEqual([]);
  }
});
