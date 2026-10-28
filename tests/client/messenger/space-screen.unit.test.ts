import { expect, test } from "bun:test";
import "./ui.support";
import { photoErrors, photoOf } from "./chat-photo.support";
import {
  buttonOff,
  call,
  formRows,
  pressButton,
  pressRow,
  rowOf,
  placeholderLabels,
  said,
} from "./space-native.support";
import { feature, chatWith, rowsOf } from "./chats.support";
import {
  draw,
  env,
  everyNode,
  styleOf,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { memberRow } from "../../../packages/client/messenger/src/features/groups/members";
import {
  spaceMemoryProgress,
  type MemoryProgress,
} from "../../../packages/client/messenger/src/features/sync/memory-progress";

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

/** The iOS rows that read the next page when they scroll into view. */
const appearing = (tree: unknown) =>
  everyNode(tree).filter((node: r<Node>) =>
    modifiersOf(node).some((modifier) => modifier.$type === "onAppear"),
  );
/** Scrolls the row that reads on into view. */
const appear = (tree: unknown) =>
  (modifierOf(appearing(tree)[0]!, "onAppear").eventListener as () => void)();

/** A page of a list as `PagedSection` reads it, ready with these items unless the test says otherwise. */
function paged<Item>(
  items: readonly Item[],
  extra: r<Record<string, unknown>> = {},
) {
  return {
    items,
    state: items.length === 0 ? "empty" : "ready",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: noop,
    retry: noop,
    ...extra,
  };
}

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
    "3 of 10 seats used\n12,000 of 1,000,000 messages this month\nRenews Nov 3",
  icon: "people",
};
const PLAN_LABEL = `Team plan, ${PLAN.subtitle}`;
const MANAGE_LABEL =
  "Team plan. 3 of 10 seats used. 12,000 of 1,000,000 messages this month. Renews Nov 3. Manage plan";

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
    expect(text(tree)).not.toMatch(/paid group|Active\./u);
    // Anyone but the owner sees the plan as information, with no chevron.
    const member = statusView({ onPlan: null });
    expect(rowOf(member.tree, PLAN_LABEL).press).toBeUndefined();
  }
});

/** Whether a tree draws an accent row tile (Android's accent is the accent fill, its quiet tile the inset grey, AD2-2). */
function accentTile(tree: unknown): boolean {
  const drawn = everyNode(tree).map(
    (node: r<Node>) => styleOf(node).backgroundColor,
  );
  return drawn.includes(env.theme.color.accent.fill);
}

test("an accent tile marks only a row that adds: Invite people has it, while the plan, messages read and memories rows have the quiet tile (AD2-2)", () => {
  useThemeKind("android");
  expect(accentTile(statusView({ progress: reading() }).tree)).toBe(false);
  expect(accentTile(membersView({ onInvite: () => undefined }).tree)).toBe(
    true,
  );
  expect(accentTile(membersView().tree)).toBe(false);
  useThemeKind("ios");
});

test("the memory reading is a row under the plan: how many messages are read and the share, waiting while none has been found, and what could not be read", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const labels = (progress: r<MemoryProgress> | null) =>
      formRows(statusView({ progress }).tree).map((row) => row.label);
    // Under the plan row, above the memories row.
    expect(labels(reading())).toEqual([
      MANAGE_LABEL,
      "Messages read, 1,240 of 18,000, 7 percent",
      "Shared memories",
    ]);
    // The first messages are still being found: the row waits instead of saying 0%, with its final title and a held
    // value line, so its words and its height do not change when the figures arrive.
    const finding = spaceMemoryProgress("active", [coverage(0, 0)])!;
    const waiting = statusView({ progress: finding }).tree;
    expect(labels(finding)[1]).toContain("Messages read");
    expect(text(waiting)).toContain("Messages read");
    expect(text(waiting)).not.toContain("Looking for messages to read");
    expect(text(waiting)).not.toContain("%");
    expect(text(waiting)).not.toContain("percent");
    // Messages that could not be read are said under the words, and never counted as read.
    const failed = labels(
      spaceMemoryProgress("active", [
        { ...coverage(100, 60), failed: 12, unavailable: 3 },
      ]),
    )[1];
    expect(failed).toContain("Messages read, 60 of 100");
    expect(failed).toContain("15 messages could not be read");
    // Done is all of them.
    expect(
      labels(spaceMemoryProgress("active", [coverage(40, 40)]))[1],
    ).toMatch(/100 percent$/u);
    // Nothing applies, so nothing is drawn.
    expect(labels(null)).toEqual([MANAGE_LABEL, "Shared memories"]);
  }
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

function linksView(
  extra: r<Record<string, unknown>> = {},
  read: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  const props = {
    read: paged(LINKS, { loadMore: () => calls.push("more"), ...read }),
    busy: false,
    onRevoke: (linkId: string) => calls.push(`revoke ${linkId}`),
    ...extra,
  };
  return { calls, tree: draw(ActiveLinksView, props) };
}

test("the invite page lists the active links, each with its own Revoke, read a page at a time, and nothing without any", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = linksView();
    pressButton(tree, LINKS[0]!.revokeLabel);
    pressButton(tree, LINKS[1]!.revokeLabel);
    expect(calls).toEqual(["revoke link-2", "revoke link-1"]);
    expect(said(tree)).toContain("Active links");
    expect(said(tree)).toContain("3 of 50 joined · Expires Oct 24");
    // No links: no section at all.
    const none = linksView({}, { items: [], state: "empty" }).tree;
    expect(said(none)).not.toContain("Active links");
    expect(formRows(none)).toEqual([]);
    // While a link is being revoked, Revoke waits.
    expect(
      buttonOff(linksView({ busy: true }).tree, LINKS[0]!.revokeLabel),
    ).toBe(true);
    expect(buttonOff(tree, LINKS[0]!.revokeLabel)).toBe(false);
    // On iOS each link can be revoked by a swipe too.
    if (kind === "ios") {
      const revoke = nodes(tree, "SwipeActions.Actions").flatMap((actions) =>
        nodes(actions, "SwiftButton"),
      );
      expect(revoke.map((button) => button.props.label)).toEqual([
        "Revoke",
        "Revoke",
      ]);
      (revoke[0]?.props.onPress as () => void)();
      expect(calls.at(-1)).toBe("revoke link-2");
    }
    // More links: iOS reads on as the last row appears, Android asks with a row.
    const more = linksView({}, { hasMore: true });
    if (kind === "ios") appear(more.tree);
    else pressRow(more.tree, "Show more links");
    expect(more.calls).toEqual(["more"]);
  }
});

const ADDRESSES = [
  { key: "i-1", email: "mei@example.com", removing: false },
  { key: "i-2", email: "ada@example.com", removing: false },
];

function invitePage(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    addresses: ADDRESSES,
    onAdd: (typed: string) => {
      calls.push(`add ${typed}`);
      return !typed.includes("bad");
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
  return { calls, page: mount(InviteSections, props), props };
}

/** Types into the address field, on either platform's native field. */
function type(page: r<{ tree: unknown }>, words: string) {
  const ios = nodes(page.tree, "SwiftTextField")[0];
  if (ios !== undefined) call(ios, "onTextChange", words);
  else call(nodes(page.tree, "TextField")[0]!, "onValueChange", words);
}

test("the invite page is the address field joined to its removable addresses, then the row that shares the link, on both platforms", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, page, props } = invitePage();
    // The field, then the addresses right under it, in one group with no heading of its own: the field is labelled Email.
    const field = kind === "ios" ? "SwiftTextField" : "TextField";
    expect(nodes(page.tree, field)).toHaveLength(1);
    const flat = everyNode(page.tree);
    const at = (words: string) =>
      flat.reduce(
        (last: number, node, index: number) =>
          text(node).includes(words) ? index : last,
        -1,
      );
    expect(flat.indexOf(nodes(page.tree, field)[0]!)).toBeLessThan(
      at("mei@example.com"),
    );
    expect(at("mei@example.com")).toBeLessThan(at("ada@example.com"));
    expect(said(page.tree)).not.toContain("Invite by email");
    expect(said(page.tree)).toContain("Invites go out as you add them.");
    // An address typed is added with the field's action, and the field empties once it is taken.
    type(page, " Ben@Example.com ");
    page.update(props);
    call(pressable(page.tree, "Add address"));
    page.update(props);
    expect(calls).toEqual(["add  Ben@Example.com "]);
    expect(pressable(page.tree, "Add address").props.disabled).toBe(true);
    // A refused address stays in the field to be fixed.
    type(page, "bad@");
    page.update(props);
    call(pressable(page.tree, "Add address"));
    page.update(props);
    expect(pressable(page.tree, "Add address").props.disabled).toBe(false);
    call(pressable(page.tree, "Remove ada@example.com"));
    pressRow(page.tree, "Share invite link");
    expect(calls.slice(1)).toEqual(["add bad@", "remove i-2", "share"]);
    // No checkbox for the link, and no invitation code anywhere.
    expect(nodes(page.tree, "Checkbox")).toHaveLength(0);
    expect(said(page.tree)).not.toMatch(/code/iu);
  }
});

test("the invite page says a wrong address under the field, waits while an address is sent or the link is made, and hides an address being removed", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const wrong = invitePage({ emailError: "Enter a valid email address." });
    expect(said(wrong.page.tree)).toContain("Enter a valid email address.");
    const adding = invitePage({ adding: true });
    type(adding.page, "c@example.com");
    adding.page.update(adding.props);
    expect(pressable(adding.page.tree, "Add address").props.disabled).toBe(
      true,
    );
    expect(
      rowOf(invitePage({ linkBusy: true }).page.tree, "Share invite link")
        .disabled,
    ).toBe(true);
    const removing = invitePage({
      addresses: [ADDRESSES[0], { ...ADDRESSES[1]!, removing: true }],
    });
    expect(said(removing.page.tree)).toContain("mei@example.com");
    expect(said(removing.page.tree)).not.toContain("ada@example.com");
  }
});

test("the invite page says a full Space's refusal with Upgrade for the owner", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const upgraded: string[] = [];
    const full = invitePage({
      status: "This Space has used all the seats on its plan.",
      onUpgrade: () => upgraded.push("upgrade"),
    });
    expect(said(full.page.tree)).toContain(
      "This Space has used all the seats on its plan.",
    );
    pressButton(full.page.tree, "Upgrade");
    expect(upgraded).toEqual(["upgrade"]);
    const member = invitePage({ status: "You cannot invite people." });
    expect(said(member.page.tree)).toContain("You cannot invite people.");
    expect(() => pressButton(member.page.tree, "Upgrade")).toThrow();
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

function membersView(
  extra: r<Record<string, unknown>> = {},
  read: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  const props = {
    read: paged(ownerRows, {
      retry: () => calls.push("retry"),
      loadMore: () => calls.push("page"),
      ...read,
    }),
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

const memberRows = (rows: readonly unknown[]) =>
  membersView({}, { items: rows }).tree;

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
    const admin = memberRows(
      MEMBERS.map((member) =>
        memberRow(member, { role: "admin", expired: false, selfId: "ada" }),
      ),
    );
    expect(rowOf(admin, "Aisha, Owner").press).toBeUndefined();
    expect(rowOf(admin, "You, Admin").press).toBeUndefined();
    expect(
      rowOf(admin, "Ben, Member · getting ready. Opens what you can do").press,
    ).toBeDefined();
    // A member can change no one.
    const plain = memberRows(
      MEMBERS.map((member) =>
        memberRow(member, { role: "member", expired: false, selfId: "ben" }),
      ),
    );
    expect(formRows(plain).every((row) => row.press === undefined)).toBe(true);
  }
});

/** The iOS swipe actions on the rows, in order, as their labels and presses. */
const swipes = (tree: unknown) =>
  nodes(tree, "SwipeActions.Actions").flatMap((actions) =>
    nodes(actions, "SwiftButton"),
  );

test("Remove is also an iOS swipe on each member the viewer may remove, and asks first; Android lists have none", () => {
  useThemeKind("ios");
  const { calls, tree } = membersView();
  const remove = swipes(tree);
  // The owner cannot remove themself: Ada and Ben have Remove.
  expect(remove.map((button) => button.props.label)).toEqual([
    "Remove",
    "Remove",
  ]);
  expect(remove[0]?.props.role).toBe("destructive");
  (remove[0]?.props.onPress as () => void)();
  expect(calls).toEqual(["remove Ada"]);
  useThemeKind("android");
  expect(nodes(membersView().tree, "SwipeActions")).toHaveLength(0);
});

test("members are read a page at a time: on iOS the last row reads the next page as it scrolls into view, on Android a Show more row does", () => {
  useThemeKind("ios");
  const ios = membersView({}, { hasMore: true });
  // Only the last row watches for being scrolled to, and not while a page is being read.
  expect(appearing(ios.tree)).toHaveLength(1);
  appear(ios.tree);
  expect(ios.calls).toEqual(["page"]);
  expect(said(ios.tree)).not.toContain("Show more members");
  const reading = membersView({}, { hasMore: true, loadingMore: true });
  expect(appearing(reading.tree)).toHaveLength(0);
  expect(said(reading.tree)).toContain("Reading members…");
  expect(appearing(membersView().tree)).toHaveLength(0);
  useThemeKind("android");
  const android = membersView({}, { hasMore: true });
  pressRow(android.tree, "Show more members");
  expect(android.calls).toEqual(["page"]);
});

test("members still being read, a failed read with Try again, and the answer to a change are each said", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const loading = membersView({}, { items: [], state: "pending" });
    // The first page is placeholder rows of the members' own shape, not a row that says it is reading.
    expect(said(loading.tree)).not.toContain("Reading members…");
    expect(placeholderLabels(loading.tree)).toEqual(["Loading members"]);
    const failed = membersView(
      {},
      { items: [], state: "failed", failed: true },
    );
    expect(said(failed.tree)).toContain("Could not read members.");
    pressButton(failed.tree, "Try again");
    expect(failed.calls).toEqual(["retry"]);
    const answer = membersView({
      status:
        "You cannot change this member. The Space may have changed; check it and try again.",
    });
    expect(said(answer.tree)).toContain("You cannot change this member.");
  }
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
    const sync = (extra: r<Record<string, unknown>>) =>
      draw(SpaceSyncView, {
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
        ...extra,
      });
    const tree = sync({});
    expect(said(tree)).toContain("Sync status");
    expect(said(tree)).toContain("Live messages paused");
    pressRow(tree, "Upgrade");
    expect(calls).toEqual(["upgrade"]);
    expect(
      said(sync({ failure: "Could not reach the Space service." })),
    ).toContain("Could not reach the Space service.");
  }
});

const CHATS = rowsOf([
  chatWith(1, 50, { title: "Mum" }),
  chatWith(2, 40, { title: "Tan family" }),
]);

function chatsView(
  extra: r<Record<string, unknown>> = {},
  read: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  const props = {
    caption: "1 chat shared.",
    status: "",
    all: false,
    locked: false,
    onToggleAll: (all: boolean) => calls.push(`all ${String(all)}`),
    read: paged(CHATS, { loadMore: () => calls.push("page"), ...read }),
    isSelected: (chatKey: string) => chatKey === CHATS[1]!.chatKey,
    onToggle: (row: r<{ chatKey: string }>) =>
      calls.push(`toggle ${row.chatKey}`),
    empty: "No chats on this phone yet.",
    ...extra,
  };
  return { calls, tree: draw(SharedChatsView, props) };
}

/** Turns Select All: SwiftUI's toggle on iOS, the switch row's toggle on Android. */
/** Select All's row, as its words read. */
const SELECT_ALL = "Select all chats, Includes chats you link later";

test("the shared chats are a section of their own: Select All, then each chat, every one a multiple choice with the platform's mark, as Choose Chats has it (R3-57, AD0-115)", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ios = kind === "ios";
    const { calls, tree } = chatsView();
    expect(said(tree)).toContain("Shared chats");
    expect(said(tree)).toContain(
      "Members see memories from the shared chats, never the messages. 1 chat shared.",
    );
    expect(said(tree)).toContain("Includes chats you link later");
    // Select All first, a choice row like the chats (no switch), then the chats.
    const labels = formRows(tree).map((row) => row.label);
    expect(labels).toEqual([
      SELECT_ALL,
      "Mum, WhatsApp",
      "Tan family, WhatsApp",
    ]);
    expect(nodes(tree, ios ? "Toggle" : "ComposeSwitch")).toHaveLength(0);
    pressRow(tree, SELECT_ALL);
    pressRow(tree, "Tan family, WhatsApp");
    expect(calls).toEqual(["all true", `toggle ${CHATS[1]!.chatKey}`]);
    // §0 R-5: iOS leads each row with the round check, filled for the picked one (never a bare
    // trailing check); Android draws a checkbox, ticked for the picked one.
    if (ios) {
      const marks = nodes(tree, "SwiftImage").map(
        (node) => node.props.systemName,
      );
      expect(marks).toContain(ICONS.checkCircle.ios);
      expect(marks).toContain(ICONS.radioOff.ios);
      expect(marks).not.toContain(ICONS.check.ios);
    } else
      expect(nodes(tree, "Checkbox").map((node) => node.props.value)).toEqual([
        false,
        false,
        true,
      ]);
  }
});

test("a shared chat draws the chat's own photo, as Chats does, and one that fails to draw is read again (AD5-7)", () => {
  useThemeKind("ios");
  const chats = rowsOf([
    chatWith(1, 50, { title: "Mum", avatar: "photo-1" }),
    chatWith(2, 40, { title: "Tan family" }),
  ]);
  const { tree } = chatsView({}, { items: chats });
  const images = nodes(tree, "Image");
  expect(images.map((image) => image.props.source)).toEqual([
    { uri: photoOf("photo-1") },
  ]);
  photoErrors.length = 0;
  (images[0]!.props.onError as () => void)();
  expect(photoErrors).toEqual(["photo-1"]);
});

test("a member sees the chats but cannot change them, and Select All on says every chat is shared", () => {
  useThemeKind("ios");
  const locked = chatsView({ locked: true, all: true });
  expect(rowOf(locked.tree, "Mum, WhatsApp").disabled).toBe(true);
  expect(rowOf(locked.tree, SELECT_ALL).disabled).toBe(true);
  expect(
    nodes(locked.tree, "SwiftImage").map((node) => node.props.systemName),
  ).toContain(ICONS.checkCircle.ios);
  useThemeKind("android");
  const android = chatsView({ locked: true, all: true });
  expect(rowOf(android.tree, SELECT_ALL).press).toBeUndefined();
  expect(nodes(android.tree, "Checkbox")[0]?.props.value).toBe(true);
  expect(rowOf(android.tree, "Mum, WhatsApp").press).toBeUndefined();
});

test("a long list of chats is drawn a window at a time, and an empty one or a failed change says why", () => {
  useThemeKind("ios");
  const ios = chatsView({}, { hasMore: true });
  expect(appearing(ios.tree)).toHaveLength(1);
  appear(ios.tree);
  expect(ios.calls).toEqual(["page"]);
  expect(said(ios.tree)).not.toContain("Show more chats");
  useThemeKind("android");
  const android = chatsView({}, { hasMore: true });
  pressRow(android.tree, "Show more chats");
  expect(android.calls).toEqual(["page"]);
  for (const kind of KINDS) {
    useThemeKind(kind);
    expect(
      said(
        chatsView(
          { empty: "No chats match your search." },
          { items: [], state: "empty" },
        ).tree,
      ),
    ).toContain("No chats match your search.");
    expect(
      placeholderLabels(chatsView({}, { items: [], state: "pending" }).tree),
    ).toEqual(["Loading chats"]);
    expect(
      said(chatsView({ status: "You can no longer change this Space." }).tree),
    ).toContain("You can no longer change this Space.");
  }
});

test("Leave is a destructive row for a member and Delete for the owner, each asking first, with its answer under it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const [owner, label] of [
      [false, "Leave this Space"],
      [true, "Delete this Space"],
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
    }
    const busy = draw(LeaveDeleteView, {
      owner: true,
      busy: true,
      onAsk: noop,
      status: "",
    });
    expect(rowOf(busy, "Delete this Space").disabled).toBe(true);
    const answered = draw(LeaveDeleteView, {
      owner: false,
      busy: false,
      onAsk: noop,
      status: "You cannot leave this Space.",
    });
    expect(text(answered)).toContain("You cannot leave this Space.");
  }
});
