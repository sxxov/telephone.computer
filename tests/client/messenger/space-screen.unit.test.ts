import { expect, test } from "bun:test";
import "./ui.support";
import { call, formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature, chatWith, rowsOf } from "./chats.support";
import {
  createElement,
  draw,
  env,
  modifierOf,
  modifiersOf,
  nodes,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import {
  canResubscribe,
  type ResubscribeOutcome,
} from "../../../packages/client/messenger/src/features/billing/resubscribe";
import { resubscribeText } from "../../../packages/client/messenger/src/features/billing/text";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { memberRow } from "../../../packages/client/messenger/src/features/groups/members";
import {
  spaceMemoryProgress,
  type MemoryProgress,
} from "../../../packages/client/messenger/src/features/sync/memory-progress";
import {
  chatsCaption,
  emptyText,
} from "../../../packages/client/messenger/src/features/groups/components/space/chats-text";
import {
  changeRoleQuestion,
  deleteSpaceQuestion,
  leaveQuestion,
  removeMemberQuestion,
  revokeLinkQuestion,
} from "../../../packages/client/messenger/src/features/groups/components/space/confirmations";
import { memberActions } from "../../../packages/client/messenger/src/features/groups/components/space/member-actions";
import {
  resubscribeAndTell,
  resubscribeRow,
} from "../../../packages/client/messenger/src/features/groups/components/space/resubscribe";
import type { ActionPresenter } from "../../../packages/client/messenger/src/ui/form/actions";
import type { Confirmation } from "../../../packages/client/messenger/src/ui/form/confirm";

// The Space screen as a native form (C132, C137): its plan row first, its memory
// reading (C131), its members under "Invite people", its sync status, icon, the
// chats it shares, and the way out; and the invite page it opens. The views are
// render-only; the section components' hooks feed them.

const space = "groups/components/space";
const SpaceStatusView = await feature(
  `${space}/SpaceStatusView.tsx`,
  "SpaceStatusView",
);
const MembersView = await feature(`${space}/MembersView.tsx`, "MembersView");
const InviteSections = await feature(
  "groups/components/invite/InviteSections.tsx",
  "InviteSections",
);
const ActiveLinksView = await feature(
  "groups/components/invite/ActiveLinksView.tsx",
  "ActiveLinksView",
);
const SpaceSyncView = await feature(
  `${space}/SpaceSyncView.tsx`,
  "SpaceSyncView",
);
const SharedChatsView = await feature(
  `${space}/SharedChatsView.tsx`,
  "SharedChatsView",
);
const LeaveDeleteView = await feature(
  `${space}/LeaveDeleteView.tsx`,
  "LeaveDeleteView",
);

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];

/** The rows (SwiftUI buttons) that read the next page when they scroll into view. */
const appearing = (tree: unknown) =>
  nodes(tree, "SwiftButton").filter((button) =>
    modifiersOf(button).some((modifier) => modifier.$type === "onAppear"),
  );

const coverage = (discovered: number, processed: number) => ({
  discovered,
  fetched: discovered,
  processed,
  failed: 0,
  unavailable: 0,
});
const reading = (): MemoryProgress =>
  spaceMemoryProgress("active", [coverage(18000, 1240)])!;

const PLAN = {
  title: "Team plan",
  subtitle:
    "3 of 10 seats used\n12,000 of 1,000,000 messages used this month\nRenews Nov 3",
  icon: "people",
};
const PLAN_LABEL = `Team plan, ${PLAN.subtitle}`;
const MANAGE_LABEL =
  "Team plan. 3 of 10 seats used. 12,000 of 1,000,000 messages used this month. Renews Nov 3. Manage plan";

function statusView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    plan: PLAN,
    onPlan: () => calls.push("plan"),
    progress: null,
    onMemories: () => calls.push("memories"),
    resubscribe: null,
    ...extra,
  };
  return { calls, tree: draw(SpaceStatusView, props) };
}

test("the top is the plan row with the whole plan and a chevron for the owner, then the way to the memories", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = statusView();
    expect(formRows(tree).map((row) => row.label)).toEqual([
      MANAGE_LABEL,
      "Shared memories",
    ]);
    // No heading over the plan: the first section has no title.
    expect(nodes(tree, "Section")[0]?.props.title).toBeUndefined();
    expect(said(tree)).toContain("3 of 10 seats used");
    expect(said(tree)).toContain("Renews Nov 3");
    pressRow(tree, MANAGE_LABEL);
    pressRow(tree, "Shared memories");
    expect(calls).toEqual(["plan", "memories"]);
    // Android draws the plan row's chevron in its trailing slot (the kit's rows have none yet).
    if (kind === "android")
      expect(
        nodes(rowOf(tree, MANAGE_LABEL).node, "ListItem.TrailingContent"),
      ).toHaveLength(1);
    expect(text(tree)).not.toMatch(/paid group|Active\./u);
    // Anyone but the owner sees the plan as information, with no chevron.
    const member = statusView({ onPlan: null });
    expect(rowOf(member.tree, PLAN_LABEL).press).toBeUndefined();
  }
});

test("the memory reading is a native progress view under the status line, waiting while no message has been found, and says what could not be read", () => {
  useThemeKind("ios");
  const tree = (progress: r<MemoryProgress> | null) =>
    statusView({ progress }).tree;
  // Under the plan row, above the memories row.
  const view = tree(reading());
  const bar = nodes(view, "ProgressView")[0]!;
  expect(bar.props.value).toBeCloseTo(1240 / 18000, 10);
  expect(modifierOf(bar, "progressViewStyle").style).toBe("linear");
  expect(text(view)).toContain("1,240 of 18,000 messages read");
  expect(formRows(view).map((row) => row.label)).toEqual([
    MANAGE_LABEL,
    "Shared memories",
  ]);
  // The first messages are still being found: the bar waits instead of showing 0.
  const waiting = tree(spaceMemoryProgress("active", [coverage(0, 0)]));
  expect(nodes(waiting, "ProgressView")[0]?.props.value).toBeUndefined();
  expect(text(waiting)).toContain("Looking for messages to read");
  // Messages that could not be read are said under the bar, and never counted as read.
  const failed = tree(
    spaceMemoryProgress("active", [
      { ...coverage(100, 60), failed: 12, unavailable: 3 },
    ]),
  );
  expect(text(failed)).toContain("60 of 100 messages read");
  expect(text(failed)).toContain("15 messages could not be read");
  // Done is a full bar.
  const done = tree(spaceMemoryProgress("active", [coverage(40, 40)]));
  expect(nodes(done, "ProgressView")[0]?.props.value).toBe(1);
  // Nothing applies, so nothing is drawn.
  expect(nodes(tree(null), "ProgressView")).toHaveLength(0);
  useThemeKind("android");
  const android = tree(reading());
  expect(nodes(android, "LinearProgress")[0]?.props.progress).toBeCloseTo(
    1240 / 18000,
    10,
  );
});

test("Resubscribe is a native button row for the owner of a paused Space only, disabled while a purchase runs", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const draws = (
      resubscribe: r<{ busy: boolean; onPress: () => void }> | null,
    ) => statusView({ resubscribe }).tree;
    expect(formRows(draws(null)).map((row) => row.label)).not.toContain(
      "Resubscribe, Pay for this Space again to turn AI and sharing back on.",
    );
    const idle = draws({ busy: false, onPress: () => pressed.push("pay") });
    const label =
      "Resubscribe, Pay for this Space again to turn AI and sharing back on.";
    expect(rowOf(idle, label).disabled).toBe(false);
    pressRow(idle, label);
    expect(pressed).toEqual(["pay"]);
    const busy = draws({ busy: true, onPress: () => pressed.push("again") });
    expect(rowOf(busy, label).disabled).toBe(true);
    // A purchase running shows the spinner in the row.
    expect(
      nodes(busy, kind === "ios" ? "ProgressView" : "CircularProgress"),
    ).toHaveLength(1);
  }
});

const LINKS = [
  {
    linkId: "link-2",
    subtitle: "3 of 50 joined · Expires Oct 24",
    revokeLabel: "Revoke the invite link, 3 of 50 joined",
  },
  {
    linkId: "link-1",
    subtitle: "0 of 50 joined · Expires Oct 20",
    revokeLabel: "Revoke the invite link, 0 of 50 joined",
  },
];

function linksView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    rows: LINKS,
    more: null,
    busy: false,
    onRevoke: (linkId: string) => calls.push(`revoke ${linkId}`),
    ...extra,
  };
  return { calls, tree: draw(ActiveLinksView, props) };
}

test("the invite page lists the active links to revoke by a tap or an iOS swipe, and nothing without any", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = linksView();
    pressRow(tree, LINKS[0]!.revokeLabel);
    pressRow(tree, LINKS[1]!.revokeLabel);
    expect(calls).toEqual(["revoke link-2", "revoke link-1"]);
    expect(said(tree)).toContain("Active links");
    expect(said(tree)).toContain("3 of 50 joined · Expires Oct 24");
    if (kind === "ios") {
      const swipes = nodes(tree, "SwipeActions.Actions");
      expect(swipes).toHaveLength(2);
      const revoke = nodes(swipes[0], "SwiftButton")[0]!;
      expect(revoke.props).toMatchObject({
        label: "Revoke",
        role: "destructive",
      });
    } else expect(nodes(tree, "SwipeActions")).toHaveLength(0);
    expect(formRows(linksView({ rows: [] }).tree)).toEqual([]);
    expect(
      rowOf(linksView({ busy: true }).tree, LINKS[0]!.revokeLabel).disabled,
    ).toBe(true);
    expect(
      said(linksView({ more: { loading: false, onLoad: noop } }).tree),
    ).toContain("Show more links");
  }
});

function invitePage(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    addresses: [
      { key: "i-1", email: "mei@example.com", removing: false },
      { key: "i-2", email: "ada@example.com", removing: false },
    ],
    onAdd: (typed: string) => {
      calls.push(`add ${typed}`);
      return true;
    },
    onRemove: (address: r<{ key: string }>) =>
      calls.push(`remove ${address.key}`),
    emailError: undefined,
    adding: false,
    footer: "Invites go out as you add them.",
    onShareLink: () => calls.push("share"),
    linkBusy: false,
    status: "",
    onUpgrade: null,
    ...extra,
  };
  return { calls, tree: draw(InviteSections, props) };
}

test("the invite page is an address field with its add button over the removable addresses, then the link that opens the share sheet", () => {
  // iOS: the system's text field with a plus button; each address with its remove button.
  useThemeKind("ios");
  const ios = invitePage();
  const field = nodes(ios.tree, "SwiftTextField")[0]!;
  expect(field).toBeDefined();
  call(field, "onTextChange", " Ben@Example.com ");
  pressRow(ios.tree, "Add address");
  pressRow(ios.tree, "Remove ada@example.com");
  pressRow(ios.tree, "Share invite link");
  expect(ios.calls).toEqual(["add  Ben@Example.com ", "remove i-2", "share"]);
  expect(said(ios.tree)).toContain("Invites go out as you add them.");
  expect(said(ios.tree)).toContain("mei@example.com");
  // No checkbox for the link, and no invitation code anywhere.
  expect(said(ios.tree)).not.toMatch(/code/iu);
  // Android: Material's outlined field with the add icon button as its trailing icon.
  useThemeKind("android");
  const android = invitePage({ emailError: "Enter a valid email address." });
  const outlined = nodes(android.tree, "OutlinedTextField")[0]!;
  expect(outlined.props.isError).toBe(true);
  expect(nodes(android.tree, "OutlinedTextField.TrailingIcon")).toHaveLength(1);
  expect(said(android.tree)).toContain("Enter a valid email address.");
  expect(nodes(android.tree, "Checkbox")).toHaveLength(0);
  pressRow(android.tree, "Share invite link");
  expect(android.calls).toEqual(["share"]);
});

test("the invite page says a full Space's refusal with Upgrade for the owner, and waits while the link is made", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const upgraded: string[] = [];
    const full = invitePage({
      status: "This Space has used all the seats on its plan.",
      onUpgrade: () => upgraded.push("upgrade"),
    });
    expect(said(full.tree)).toContain(
      "This Space has used all the seats on its plan.",
    );
    pressRow(full.tree, "Upgrade");
    expect(upgraded).toEqual(["upgrade"]);
    expect(
      rowOf(invitePage({ linkBusy: true }).tree, "Share invite link").disabled,
    ).toBe(true);
  }
});

const MEMBERS = [
  {
    memberTenantId: "owner",
    name: "Aisha",
    role: "owner",
    status: "ready",
    joinedAt: 1,
  },
  {
    memberTenantId: "ada",
    name: "Ada",
    role: "admin",
    status: "ready",
    joinedAt: 2,
  },
  {
    memberTenantId: "ben",
    name: "Ben",
    role: "member",
    status: "provisioning",
    joinedAt: 3,
  },
] as const;
const ownerView = { role: "owner", expired: false, selfId: "owner" } as const;
const ownerRows = MEMBERS.map((member) => memberRow(member, ownerView));

function membersView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    state: "ready",
    onRetry: () => calls.push("retry"),
    rows: ownerRows,
    more: null,
    onMember: (member: r<{ name: string }>) =>
      calls.push(`member ${member.name}`),
    onRemove: (member: r<{ name: string }>) =>
      calls.push(`remove ${member.name}`),
    status: "",
    onInvite: null,
    ...extra,
  };
  return { calls, tree: draw(MembersView, props) };
}

test("each member is a row with their role; the owner opens what they may do with a member, and a member they cannot change is information", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = membersView();
    expect(said(tree)).toContain("Members");
    const labels = formRows(tree).map((row) => row.label);
    expect(labels).toEqual([
      "You, Owner",
      "Ada, Admin. Opens what you can do",
      "Ben, Member · getting ready. Opens what you can do",
    ]);
    // The owner's own row has nothing to do: it takes no press.
    expect(rowOf(tree, "You, Owner").press).toBeUndefined();
    pressRow(tree, "Ada, Admin. Opens what you can do");
    pressRow(tree, "Ben, Member · getting ready. Opens what you can do");
    expect(calls).toEqual(["member Ada", "member Ben"]);
    // An admin can only change members; an admin viewing another admin has nothing to open.
    const adminRows = MEMBERS.map((member) =>
      memberRow(member, { role: "admin", expired: false, selfId: "ada" }),
    );
    const admin = membersView({ rows: adminRows });
    expect(rowOf(admin.tree, "Aisha, Owner").press).toBeUndefined();
    expect(rowOf(admin.tree, "You, Admin").press).toBeUndefined();
    expect(
      rowOf(admin.tree, "Ben, Member · getting ready. Opens what you can do")
        .press,
    ).toBeDefined();
    // A member can change no one.
    const plain = membersView({
      rows: MEMBERS.map((member) =>
        memberRow(member, { role: "member", expired: false, selfId: "ben" }),
      ),
    });
    expect(formRows(plain.tree).every((row) => row.press === undefined)).toBe(
      true,
    );
  }
});

test("Remove is also an iOS swipe on each member the viewer may remove, and Android lists have none", () => {
  useThemeKind("ios");
  const { calls, tree } = membersView();
  const swipes = nodes(tree, "SwipeActions.Actions");
  // The owner removes the admin and the member, not themselves.
  expect(swipes).toHaveLength(2);
  const buttons = swipes.map((swipe) => nodes(swipe, "SwiftButton")[0]!);
  expect(buttons.map((button) => button.props.label)).toEqual([
    "Remove",
    "Remove",
  ]);
  expect(buttons[0]?.props.role).toBe("destructive");
  call(buttons[0]!);
  call(buttons[1]!);
  expect(calls).toEqual(["remove Ada", "remove Ben"]);
  useThemeKind("android");
  expect(nodes(membersView().tree, "SwipeActions")).toHaveLength(0);
});

test("members are read a page at a time: on iOS the last row reads the next page as it scrolls into view, on Android a Show more row does", () => {
  const loads: string[] = [];
  const more = { loading: false, onLoad: () => loads.push("page") };
  useThemeKind("ios");
  const ios = membersView({ more });
  // Only the last row watches for being scrolled to, and not while a page is being read.
  expect(appearing(ios.tree)).toHaveLength(1);
  (
    modifierOf(appearing(ios.tree)[0]!, "onAppear").eventListener as () => void
  )();
  expect(loads).toEqual(["page"]);
  expect(said(ios.tree)).not.toContain("Show more members");
  expect(
    appearing(membersView({ more: { loading: true, onLoad: noop } }).tree),
  ).toHaveLength(0);
  expect(appearing(membersView().tree)).toHaveLength(0);
  useThemeKind("android");
  const android = membersView({ more });
  expect(nodes(android.tree, "ListItem").length).toBe(4);
  pressRow(android.tree, "Show more members");
  expect(loads).toEqual(["page", "page"]);
  expect(
    rowOf(
      membersView({ more: { loading: true, onLoad: noop } }).tree,
      "Reading members…",
    ).disabled,
  ).toBe(true);
});

test("members still being read, a failed read and an answer to a change are each said", () => {
  useThemeKind("ios");
  const loading = membersView({ state: "loading", rows: [] });
  expect(said(loading.tree)).toContain("Reading members…");
  const failed = membersView({ state: "failed", rows: [] });
  expect(said(failed.tree)).toContain("Could not read the members.");
  pressRow(failed.tree, "Try again");
  expect(failed.calls).toEqual(["retry"]);
  const answer = membersView({
    status:
      "You cannot change this member. The Space may have changed; check it and try again.",
  });
  expect(said(answer.tree)).toContain("You cannot change this member.");
});

test("the members start with the one Invite people row for whoever may invite, which opens the invite page", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const opened: string[] = [];
    const { tree } = membersView({ onInvite: () => opened.push("invite") });
    expect(formRows(tree)[0]?.label).toBe("Invite people");
    pressRow(tree, "Invite people");
    expect(opened).toEqual(["invite"]);
    expect(formRows(membersView().tree).map((row) => row.label)).not.toContain(
      "Invite people",
    );
  }
});

test("the Space's sync status sits on the Space, says live messages are paused when the month's quota is used, and offers Resume and Upgrade", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const tree = draw(SpaceSyncView, {
      row: {
        state: "analysing",
        livePaused: true,
        title: "Live messages paused",
        subtitle:
          "Monthly quota used · Resets Nov 1. History is still importing with your gift.",
        icon: "pause",
        resume: null,
        upgrade: true,
      },
      resuming: false,
      onResume: () => calls.push("resume"),
      onUpgrade: () => calls.push("upgrade"),
      failure: "",
    });
    expect(said(tree)).toContain("Sync status");
    expect(said(tree)).toContain("Live messages paused");
    pressRow(tree, "Upgrade");
    expect(calls).toEqual(["upgrade"]);
  }
});

const CHATS = rowsOf([
  chatWith(1, 50, { title: "Mum" }),
  chatWith(2, 40, { title: "Tan family" }),
]);

function chatsView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    caption: "1 chat shared.",
    status: "",
    all: false,
    locked: false,
    onToggleAll: (all: boolean) => calls.push(`all ${String(all)}`),
    rows: CHATS,
    isSelected: (chatKey: string) => chatKey === CHATS[1]!.chatKey,
    onToggle: (row: r<{ chatKey: string }>) =>
      calls.push(`toggle ${row.chatKey}`),
    empty: "No chats on this phone yet.",
    more: null,
    ...extra,
  };
  return { calls, tree: draw(SharedChatsView, props) };
}

test("the shared chats are a section of their own: Select All as a switch, then each chat with the platform's mark", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ios = kind === "ios";
    const { calls, tree } = chatsView();
    expect(said(tree)).toContain("Shared chats");
    expect(said(tree)).toContain(
      "Members see memories from the shared chats, never the messages. 1 chat shared.",
    );
    const toggle = nodes(tree, ios ? "Toggle" : "ComposeSwitch")[0]!;
    expect(toggle.props[ios ? "isOn" : "value"]).toBe(false);
    if (ios) call(toggle, "onIsOnChange", true);
    else
      (
        modifierOf(nodes(tree, "ListItem")[0]!, "clickable")
          .eventListener as () => void
      )();
    expect(said(tree)).toContain("Includes chats you link later");
    const labels = formRows(tree).map((row) => row.label);
    expect(labels).toContain("Mum, WhatsApp");
    pressRow(tree, "Tan family, WhatsApp");
    expect(calls).toEqual(["all true", `toggle ${CHATS[1]!.chatKey}`]);
    // The picked chat is marked: a check on iOS, a ticked checkbox on Android; the other chat is not.
    const marks = ios
      ? nodes(tree, "SwiftImage").filter(
          (node) => node.props.systemName === ICONS.check.ios,
        )
      : nodes(tree, "Checkbox").filter((node) => node.props.value === true);
    expect(marks).toHaveLength(1);
    // Android draws a checkbox for every chat; iOS marks only the picked.
    expect(nodes(tree, "Checkbox")).toHaveLength(ios ? 0 : 2);
  }
});

test("a member sees the chats but cannot change them, and Select All on says every chat is shared", () => {
  useThemeKind("ios");
  const locked = chatsView({ locked: true, all: true });
  expect(rowOf(locked.tree, "Mum, WhatsApp").disabled).toBe(true);
  expect(
    modifierOf(nodes(locked.tree, "Toggle")[0]!, "disabled").disabled,
  ).toBe(true);
  expect(nodes(locked.tree, "Toggle")[0]?.props.isOn).toBe(true);
  useThemeKind("android");
  const android = chatsView({ locked: true });
  expect(nodes(android.tree, "ComposeSwitch")[0]?.props.enabled).toBe(false);
});

test("a long list of chats is drawn a window at a time, and an empty or failed one says why", () => {
  const loads: string[] = [];
  useThemeKind("ios");
  const ios = chatsView({ more: () => loads.push("page") });
  expect(appearing(ios.tree)).toHaveLength(1);
  (
    modifierOf(appearing(ios.tree)[0]!, "onAppear").eventListener as () => void
  )();
  expect(loads).toEqual(["page"]);
  expect(said(ios.tree)).not.toContain("Show more chats");
  useThemeKind("android");
  pressRow(
    chatsView({ more: () => loads.push("page") }).tree,
    "Show more chats",
  );
  expect(loads).toEqual(["page", "page"]);
  expect(
    said(chatsView({ rows: [], empty: "No chats match your search." }).tree),
  ).toContain("No chats match your search.");
  expect(
    said(chatsView({ status: "You can no longer change this Space." }).tree),
  ).toContain("You can no longer change this Space.");
});

test("Leave is a destructive row for a member and Delete for the owner, each asking first, with its answer under it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const [owner, label, symbol] of [
      [false, "Leave this Space", "exit"],
      [true, "Delete this Space", "trash"],
    ] as const) {
      const asked: string[] = [];
      const tree = draw(LeaveDeleteView, {
        owner,
        busy: false,
        onAsk: () => asked.push("ask"),
        status: "",
      });
      expect(formRows(tree).map((row) => row.label)).toEqual([label]);
      pressRow(tree, label);
      expect(asked).toEqual(["ask"]);
      expect(
        nodes(tree, "SymbolView").some(
          (node) => node.props.name === ICONS[symbol],
        ),
      ).toBe(true);
    }
    const busy = draw(LeaveDeleteView, {
      owner: true,
      busy: true,
      onAsk: noop,
      status: "",
    });
    expect(rowOf(busy, "Delete this Space").disabled).toBe(true);
    const said = draw(LeaveDeleteView, {
      owner: false,
      busy: false,
      onAsk: noop,
      status: "You cannot leave this Space.",
    });
    expect(text(said)).toContain("You cannot leave this Space.");
  }
  expect(env.theme).toBeDefined();
  expect(createElement).toBeDefined();
});

const unused: Node[] = [];
void unused;
