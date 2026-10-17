import { expect, test } from "bun:test";
import { feature } from "./chats.support";
import {
  decorations,
  dialogOf,
  dialogsOf,
  draw,
  nodes,
  symbols,
  pressable,
  text,
  touchHeight,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The Space screen (the old paid-group screen, rebuilt from the primitives):
// its top, its members, the invitations and the ways out. The views are
// render-only; the section components' hooks feed them.

const space = "groups/components/space";
const SpaceTop = await feature(`${space}/SpaceTop.tsx`, "SpaceTop");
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
const LeaveDeleteView = await feature(
  `${space}/LeaveDeleteView.tsx`,
  "LeaveDeleteView",
);

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios-glass", "ios-opaque", "android"];
const call = (node: r<Node>, prop = "onPress", ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);

test("the top names the Space as the large title on iOS, says its status, and opens the shared memories", () => {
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
      const tree = draw(SpaceTop, {
        name: "Family",
        status,
        icon: null,
        notice: "",
        onMemories: () => opened.push("memories"),
      });
      expect(text(tree)).toContain(line);
      expect(text(tree)).not.toMatch(/paid group/iu);
      const titles = nodes(tree, "Text").filter(
        (node) => text(node) === "Family",
      );
      expect(titles).toHaveLength(kind === "android" ? 0 : 1);
      call(pressable(tree, "Shared memories"));
      expect(opened).toEqual(["memories"]);
    }
  }
  useThemeKind("ios-glass");
  const missing = draw(SpaceTop, {
    name: null,
    status: null,
    icon: null,
    notice: "Loading Space…",
    onMemories: noop,
  });
  expect(text(missing)).toBe("Loading Space…");
  expect(nodes(missing, "Pressable")).toHaveLength(0);
});

test("the top draws the Space's chosen icon, or its first letter until it has one", () => {
  useThemeKind("ios-glass");
  const top = (icon: unknown) =>
    draw(SpaceTop, {
      name: "Family",
      status: "active",
      icon,
      notice: "",
      onMemories: noop,
    });
  const chosen = top({ icon: "trophy", tone: 2 });
  expect(symbols(chosen, "trophy")).toHaveLength(1);
  const circle = nodes(chosen, "View").find(
    (node) => (node.props.style as { width?: number })?.width === 64,
  );
  expect(circle).toBeDefined();
  // No icon: the first letter, as an avatar draws it, and no glyph.
  const bare = top(null);
  expect(symbols(bare, "trophy")).toHaveLength(0);
  expect(nodes(bare, "Text").some((node) => text(node) === "F")).toBe(true);
  // Android draws it too.
  useThemeKind("android");
  expect(symbols(top({ icon: "heart", tone: 0 }), "heart")).toHaveLength(1);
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
    ...extra,
  };
  return { calls, tree: draw(InviteLinkView, props) };
}

test("the owner makes an invite link, shares the one just made, and revokes any listed link", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = linkView({ shareable: true });
    expect(text(tree)).toContain("Invite link");
    expect(text(tree)).toContain("Share invite link");
    expect(text(tree)).toContain("3 of 50 joined · Expires Oct 24");
    expect(text(tree)).toContain("Revoke a link to stop it");
    call(pressable(tree, "Share"));
    call(pressable(tree, "Create invite link"));
    call(pressable(tree, "Revoke the invite link, 0 of 50 joined"));
    expect(calls).toEqual(["share", "create", "revoke link-1"]);
    for (const label of ["Share", "Revoke the invite link, 3 of 50 joined"])
      expect(touchHeight(pressable(tree, label))).toBeGreaterThanOrEqual(44);
    expect(decorations(tree)).toEqual([]);
  }
});

test("only a link whose token this phone holds can be shared, and a try in flight, a failed read and more pages are each said", () => {
  useThemeKind("ios-glass");
  const plain = linkView();
  expect(text(plain.tree)).not.toContain("Share invite link");
  expect(
    nodes(plain.tree, "Pressable").some(
      (node) => node.props.accessibilityLabel === "Share",
    ),
  ).toBe(false);
  const busy = linkView({ busy: true });
  expect(pressable(busy.tree, "Create invite link").props.disabled).toBe(true);
  expect(
    pressable(busy.tree, "Revoke the invite link, 3 of 50 joined").props
      .disabled,
  ).toBe(true);
  const loading = linkView({ state: "loading", rows: [] });
  expect(text(loading.tree)).toContain("Reading invite links…");
  const failed = linkView({ state: "failed", rows: [] });
  expect(text(failed.tree)).toContain("Could not read the invite links.");
  call(pressable(failed.tree, "Try again"));
  expect(failed.calls).toEqual(["retry"]);
  const loaded: string[] = [];
  const more = linkView({
    more: { loading: false, onLoad: () => loaded.push("more") },
  });
  call(pressable(more.tree, "Show more links"));
  expect(loaded).toEqual(["more"]);
  expect(
    pressable(
      linkView({ more: { loading: true, onLoad: noop } }).tree,
      "Reading links…",
    ).props.disabled,
  ).toBe(true);
  expect(
    text(
      linkView({ status: "You cannot manage invite links in this Space." })
        .tree,
    ),
  ).toContain("You cannot manage invite links in this Space.");
  // No links and a settled read: just the make row, with no empty list under it.
  expect(nodes(linkView({ rows: [] }).tree, "Pressable")).toHaveLength(1);
});

const MEMBERS = [
  {
    memberTenantId: "me",
    name: "You",
    subtitle: "Owner",
    makeRole: null,
    removable: false,
  },
  {
    memberTenantId: "mei",
    name: "Mei",
    subtitle: "Admin",
    makeRole: "member",
    removable: true,
  },
  {
    memberTenantId: "wj",
    name: "Wei Jie",
    subtitle: "Member · getting ready",
    makeRole: "admin",
    removable: true,
  },
];

function members(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    state: "ready",
    onRetry: () => calls.push("retry"),
    rows: MEMBERS,
    more: null,
    busy: false,
    onRole: (member: r<{ memberTenantId: string }>) =>
      calls.push(`role ${member.memberTenantId}`),
    onRemove: (member: r<{ memberTenantId: string }>) =>
      calls.push(`remove ${member.memberTenantId}`),
    status: "",
    ...extra,
  };
  return { calls, tree: draw(MembersView, props) };
}

test("each member is a row with their role, and the owner can change a role or remove them", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = members();
    expect(text(tree)).toContain("Members");
    expect(text(tree)).toContain("You");
    expect(text(tree)).toContain("Owner");
    expect(text(tree)).toContain("Member · getting ready");
    call(pressable(tree, "Make member: Mei"));
    call(pressable(tree, "Remove Mei from the Space"));
    call(pressable(tree, "Make admin: Wei Jie"));
    expect(calls).toEqual(["role mei", "remove mei", "role wj"]);
    for (const label of ["Make member: Mei", "Remove Wei Jie from the Space"])
      expect(touchHeight(pressable(tree, label))).toBeGreaterThanOrEqual(44);
    // The owner's own row offers nothing.
    expect(nodes(tree, "Pressable")).toHaveLength(4);
    expect(decorations(tree)).toEqual([]);
  }
});

test("members still being read, a failed read, more pages and an answer to a change are each said", () => {
  useThemeKind("ios-glass");
  expect(text(members({ state: "loading", rows: [] }).tree)).toContain(
    "Reading members…",
  );
  const failed = members({ state: "failed", rows: [] });
  expect(text(failed.tree)).toContain("Could not read the members.");
  call(pressable(failed.tree, "Try again"));
  expect(failed.calls).toEqual(["retry"]);
  const loaded: string[] = [];
  const more = members({
    more: { loading: false, onLoad: () => loaded.push("more") },
  });
  call(pressable(more.tree, "Show more members"));
  expect(loaded).toEqual(["more"]);
  const loading = members({ more: { loading: true, onLoad: noop } });
  expect(pressable(loading.tree, "Reading members…").props.disabled).toBe(true);
  const busy = members({ busy: true });
  expect(pressable(busy.tree, "Make member: Mei").props.disabled).toBe(true);
  expect(
    text(members({ status: "You cannot change this member." }).tree),
  ).toContain("You cannot change this member.");
});

function form(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    email: "mei@example.com",
    onEmail: (email: string) => calls.push(`email ${email}`),
    role: "member",
    onRole: (role: string) => calls.push(`role ${role}`),
    busy: false,
    onInvite: () => calls.push("invite"),
    issued: null,
    onShare: () => calls.push("share"),
    onRevoke: () => calls.push("revoke"),
    status: "",
    ...extra,
  };
  return { calls, tree: draw(InviteForm, props) };
}

test("the owner invites by address with a role; an admin has no role to give", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = form();
    const [field] = nodes(tree, "TextInput");
    expect(field?.props).toMatchObject({
      accessibilityLabel: "Email to invite",
      value: "mei@example.com",
    });
    call(field!, "onChangeText", "wj@example.com");
    call(pressable(tree, "Admin"));
    call(pressable(tree, "Send invitation"));
    expect(calls).toEqual(["email wj@example.com", "role admin", "invite"]);
    expect(pressable(tree, "Member").props.accessibilityState).toEqual({
      checked: true,
    });
    const admin = draw(InviteForm, {
      email: "x@example.com",
      onEmail: noop,
      role: null,
      onRole: noop,
      busy: false,
      onInvite: noop,
      issued: null,
      onShare: noop,
      onRevoke: noop,
      status: "",
    });
    expect(
      nodes(admin, "Pressable").map((node) => node.props.accessibilityLabel),
    ).toEqual(["Send invitation"]);
  }
});

test("an empty address or a try in flight cannot send, and the invitation's code can be shared or revoked once", () => {
  useThemeKind("ios-glass");
  expect(
    pressable(form({ email: "  " }).tree, "Send invitation").props.disabled,
  ).toBe(true);
  expect(
    pressable(form({ busy: true }).tree, "Send invitation").props.disabled,
  ).toBe(true);
  const issued = form({ issued: { revoked: false, revoking: false } });
  expect(text(issued.tree)).toContain(
    "Send this code to the person you invited",
  );
  expect(text(issued.tree)).toContain("under Join a Space in Settings");
  call(pressable(issued.tree, "Share code"));
  call(pressable(issued.tree, "Revoke this invitation"));
  expect(issued.calls).toEqual(["share", "revoke"]);
  const revoked = form({ issued: { revoked: true, revoking: false } });
  expect(pressable(revoked.tree, "Invitation revoked").props.disabled).toBe(
    true,
  );
  expect(
    pressable(
      form({ issued: { revoked: false, revoking: true } }).tree,
      "Revoke this invitation",
    ).props.disabled,
  ).toBe(true);
  expect(
    text(form({ status: "You cannot invite people to this Space." }).tree),
  ).toContain("You cannot invite people to this Space.");
});

test("the codes of the invitations made with the Space are listed to share, and nothing shows without any", () => {
  useThemeKind("ios-glass");
  const shared: string[] = [];
  const invitations = [
    { email: "mei@example.com", token: "A".repeat(43) },
    { email: "wj@example.com", token: "B".repeat(43) },
  ];
  const tree = draw(IssuedInvitationsView, {
    invitations,
    onShare: (invitation: r<{ email: string }>) =>
      shared.push(invitation.email),
  });
  expect(text(tree)).toContain("Invitation codes");
  expect(text(tree)).toContain("mei@example.com");
  expect(text(tree)).toContain("They enter it under Join a Space in Settings");
  // A code is never written on the screen: it goes out through Share.
  expect(text(tree)).not.toContain("A".repeat(43));
  call(pressable(tree, "Share the code for wj@example.com"));
  expect(shared).toEqual(["wj@example.com"]);
  expect(
    text(draw(IssuedInvitationsView, { invitations: [], onShare: noop })),
  ).toBe("");
});

function leaveDelete(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    name: "Family",
    owner: false,
    asking: false,
    busy: false,
    onAsk: () => calls.push("ask"),
    onCancel: () => calls.push("cancel"),
    onConfirm: () => calls.push("confirm"),
    status: "",
    ...extra,
  };
  return { calls, tree: draw(LeaveDeleteView, props) };
}

test("a member leaves the Space after a confirmation, and the dialog is closed until asked", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = leaveDelete();
    // Closed: an iOS dialog is mounted and not shown, an Android one is not composed.
    expect(dialogsOf(tree).every((dialog) => !dialog.props.visible)).toBe(true);
    call(pressable(tree, "Leave this Space"));
    expect(calls).toEqual(["ask"]);
    const asking = leaveDelete({ asking: true });
    const modal = dialogOf(asking.tree, "Leave Family?");
    expect(modal.props.visible).toBe(true);
    expect(text(modal)).toContain(
      "Its shared memories are removed from this phone.",
    );
    call(pressable(modal, "Leave"));
    call(pressable(modal, "Cancel"));
    expect(asking.calls).toEqual(["confirm", "cancel"]);
  }
});

test("the owner deletes the Space for every member after being told what they lose", () => {
  useThemeKind("ios-glass");
  const asking = leaveDelete({ owner: true, asking: true });
  const modal = dialogOf(asking.tree, "Delete Family?");
  expect(modal.props.visible).toBe(true);
  expect(text(modal)).toContain("Delete “Family” for every member?");
  expect(text(modal)).toContain("Everyone's own memories stay.");
  call(pressable(modal, "Delete for everyone"));
  expect(asking.calls).toEqual(["confirm"]);
  const row = leaveDelete({ owner: true });
  expect(row.tree).toBeDefined();
  expect(pressable(row.tree, "Delete this Space").props.disabled).toBe(false);
  expect(
    pressable(leaveDelete({ busy: true }).tree, "Leave this Space").props
      .disabled,
  ).toBe(true);
  expect(
    text(leaveDelete({ status: "You cannot leave this Space." }).tree),
  ).toContain("You cannot leave this Space.");
});
