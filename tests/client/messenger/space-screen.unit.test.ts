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
  inviteByEmailPrompt,
  leaveQuestion,
  removeMemberQuestion,
  revokeInvitationQuestion,
  revokeLinkQuestion,
} from "../../../packages/client/messenger/src/features/groups/components/space/confirmations";
import { memberActions } from "../../../packages/client/messenger/src/features/groups/components/space/member-actions";
import {
  resubscribeAndTell,
  resubscribeRow,
} from "../../../packages/client/messenger/src/features/groups/components/space/resubscribe";
import type { ActionPresenter } from "../../../packages/client/messenger/src/features/groups/components/form/actions";
import type { Confirmation } from "../../../packages/client/messenger/src/features/groups/components/form/confirm";

// The Space screen as a native form (C132): its status and memory reading
// (C131), invitations, members, icon, the chats it shares, and the way out.
// The views are render-only; the section components' hooks feed them.

const space = "groups/components/space";
const SpaceStatusView = await feature(
  `${space}/SpaceStatusView.tsx`,
  "SpaceStatusView",
);
const MembersView = await feature(`${space}/MembersView.tsx`, "MembersView");
const InviteForm = await feature(`${space}/InviteForm.tsx`, "InviteForm");
const IssuedInvitationsView = await feature(
  `${space}/IssuedInvitationsView.tsx`,
  "IssuedInvitationsView",
);
const InviteLinkView = await feature(
  `${space}/InviteLinkView.tsx`,
  "InviteLinkView",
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

test("the top says the Space's status, then how far its messages have been read for memories, then the way to the memories", () => {
  const states = {
    provisioning: "Getting ready: AI is not available yet.",
    active: "Active.",
    paused: "Paused: AI and sharing are off until the Space is paid again.",
    expired: "Expired.",
  } as const;
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const [status, line] of Object.entries(states)) {
      const opened: string[] = [];
      const tree = draw(SpaceStatusView, {
        status,
        progress: null,
        onMemories: () => opened.push("memories"),
        resubscribe: null,
      });
      expect(formRows(tree).map((row) => row.label)).toEqual([
        line,
        "Shared memories",
      ]);
      expect(text(tree)).not.toMatch(/paid group/iu);
      pressRow(tree, "Shared memories");
      expect(opened).toEqual(["memories"]);
    }
  }
});

test("the memory reading is a native progress view under the status line, waiting while no message has been found, and says what could not be read", () => {
  useThemeKind("ios");
  const tree = (progress: r<MemoryProgress> | null) =>
    draw(SpaceStatusView, {
      status: "active",
      progress,
      onMemories: noop,
      resubscribe: null,
    });
  // Under the status line, above the memories row.
  const view = tree(reading());
  const bar = nodes(view, "ProgressView")[0]!;
  expect(bar.props.value).toBeCloseTo(1240 / 18000, 10);
  expect(modifierOf(bar, "progressViewStyle").style).toBe("linear");
  expect(text(view)).toContain("1,240 of 18,000 messages read");
  expect(formRows(view).map((row) => row.label)).toEqual([
    "Active.",
    "Shared memories",
  ]);
  const order = nodes(view, "SwiftText").map((node) => text(node));
  expect(order.indexOf("Active.")).toBeLessThan(
    order.indexOf("1,240 of 18,000 messages read"),
  );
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
    ) =>
      draw(SpaceStatusView, {
        status: "paused",
        progress: null,
        onMemories: noop,
        resubscribe,
      });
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

function linkView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    state: "ready",
    onRetry: () => calls.push("retry"),
    shareable: false,
    onShare: () => calls.push("share"),
    rows: LINKS,
    more: null,
    busy: false,
    onCreate: () => calls.push("create"),
    onRevoke: (linkId: string) => calls.push(`revoke ${linkId}`),
    status: "",
    onUpgrade: null,
    ...extra,
  };
  return { calls, tree: draw(InviteLinkView, props) };
}

test("the owner makes an invite link, shares the one just made, and asks to revoke any listed link by a tap or an iOS swipe", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = linkView({ shareable: true });
    pressRow(tree, "Create invite link");
    pressRow(tree, "Share invite link, Send it in any app");
    pressRow(tree, LINKS[0]!.revokeLabel);
    pressRow(tree, LINKS[1]!.revokeLabel);
    expect(calls).toEqual([
      "create",
      "share",
      "revoke link-2",
      "revoke link-1",
    ]);
    expect(said(tree)).toContain("3 of 50 joined · Expires Oct 24");
    expect(said(tree)).toContain("Anyone with the link can join as a member");
    if (kind === "ios") {
      // Each listed link also swipes to Revoke, which asks the same question.
      const swipes = nodes(tree, "SwipeActions.Actions");
      expect(swipes).toHaveLength(2);
      const revoke = nodes(swipes[0], "SwiftButton")[0]!;
      expect(revoke.props).toMatchObject({
        label: "Revoke",
        role: "destructive",
      });
      call(revoke);
      expect(calls.at(-1)).toBe("revoke link-2");
    } else expect(nodes(tree, "SwipeActions")).toHaveLength(0);
  }
});

test("only a link whose token this phone holds can be shared, and a try in flight, a failed read and more pages are each said", () => {
  useThemeKind("ios");
  const none = linkView();
  expect(formRows(none.tree).map((row) => row.label)).not.toContain(
    "Share invite link, Send it in any app",
  );
  const busy = linkView({ busy: true });
  expect(rowOf(busy.tree, "Create invite link").disabled).toBe(true);
  expect(rowOf(busy.tree, LINKS[0]!.revokeLabel).disabled).toBe(true);
  const loading = linkView({ state: "loading", rows: [] });
  expect(said(loading.tree)).toContain("Reading invite links…");
  const failed = linkView({ state: "failed", rows: [] });
  expect(said(failed.tree)).toContain("Could not read the invite links.");
  pressRow(failed.tree, "Try again");
  expect(failed.calls).toEqual(["retry"]);
  const more = linkView({ more: { loading: false, onLoad: () => undefined } });
  expect(said(more.tree)).toContain("Show more links");
  expect(
    said(linkView({ more: { loading: true, onLoad: noop } }).tree),
  ).toContain("Reading links…");
  const refused = linkView({
    status: "You cannot manage invite links in this Space.",
  });
  expect(said(refused.tree)).toContain(
    "You cannot manage invite links in this Space.",
  );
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

function inviteForm(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    onAsk: () => calls.push("ask"),
    busy: false,
    issued: null,
    onShare: () => calls.push("share"),
    onRevoke: () => calls.push("revoke"),
    status: "",
    onUpgrade: null,
    ...extra,
  };
  return { calls, tree: draw(InviteForm, props) };
}

test("Invite by email asks for an address in a native alert; the invitation just issued has a code to share and to revoke once", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = inviteForm();
    expect(said(tree)).toContain("Invite someone");
    pressRow(tree, "Invite by email");
    expect(calls).toEqual(["ask"]);
    // Nothing to share before an invitation is made.
    expect(formRows(tree)).toHaveLength(1);
    const sent = inviteForm({ issued: { revoked: false, revoking: false } });
    pressRow(
      sent.tree,
      "Send this code to the person you invited, They enter it under Join a Space in Settings., Share code",
    );
    pressRow(sent.tree, "Revoke this invitation");
    expect(sent.calls).toEqual(["share", "revoke"]);
    const revoked = inviteForm({ issued: { revoked: true, revoking: false } });
    expect(rowOf(revoked.tree, "Invitation revoked").disabled).toBe(true);
    expect(
      rowOf(
        inviteForm({ issued: { revoked: false, revoking: true } }).tree,
        "Revoke this invitation",
      ).disabled,
    ).toBe(true);
    expect(
      rowOf(inviteForm({ busy: true }).tree, "Invite by email").disabled,
    ).toBe(true);
    expect(
      said(
        inviteForm({ status: "You cannot invite people to this Space." }).tree,
      ),
    ).toContain("You cannot invite people to this Space.");
  }
});

test("the codes of the invitations made with the Space are listed to share, and nothing shows without any", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const shared: string[] = [];
    const tree = draw(IssuedInvitationsView, {
      invitations: [
        { email: "mei@example.com", token: "T1" },
        { email: "ada@example.com", token: "T2" },
      ],
      onShare: (invitation: r<{ token: string }>) =>
        shared.push(invitation.token),
    });
    expect(said(tree)).toContain("Invitation codes");
    expect(said(tree)).toContain(
      "They enter it under Join a Space in Settings. The codes are shown once.",
    );
    pressRow(tree, "Share the code for ada@example.com");
    expect(shared).toEqual(["T2"]);
    const empty = draw(IssuedInvitationsView, {
      invitations: [],
      onShare: noop,
    });
    expect(text(empty)).toBe("");
    expect(formRows(empty)).toEqual([]);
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
