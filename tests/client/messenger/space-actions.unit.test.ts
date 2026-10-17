import { expect, test } from "bun:test";
import "./ui.support";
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
import { shareInvite } from "../../../packages/client/messenger/src/features/groups/components/space/share";
import { inviteMessage } from "../../../packages/client/messenger/src/features/groups/invite-link";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { memberActions } from "../../../packages/client/messenger/src/features/groups/components/space/member-actions";
import {
  resubscribeAndTell,
  resubscribeRow,
} from "../../../packages/client/messenger/src/features/groups/components/space/resubscribe";
import {
  canResubscribe,
  type ResubscribeOutcome,
} from "../../../packages/client/messenger/src/features/billing/resubscribe";
import { resubscribeText } from "../../../packages/client/messenger/src/features/billing/text";
import { memberRow } from "../../../packages/client/messenger/src/features/groups/members";
import type { ActionPresenter } from "../../../packages/client/messenger/src/features/groups/components/form/actions";
import type { Confirmation } from "../../../packages/client/messenger/src/features/groups/components/form/confirm";

// What the Space screen does when a row is chosen (C132, C131): the Resubscribe
// of a paused Space and how it ends, the confirmation each privileged or
// destructive change asks first, what a tap on a member offers, and the words
// of the chats section. All of it is plain data and functions; the screen's
// hooks only feed them.

const noop = () => undefined;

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

test("the Resubscribe row follows who owns the Space and whether it is paused, and says whether a purchase runs", () => {
  const group = (status: string, role: string) => ({ status, role }) as never;
  const billing = (busy: boolean) => ({ canResubscribe, busy });
  const start = () => undefined;
  expect(
    resubscribeRow(group("paused", "owner"), billing(false), start),
  ).toEqual({
    busy: false,
    onPress: start,
  });
  expect(
    resubscribeRow(group("paused", "owner"), billing(true), start)?.busy,
  ).toBe(true);
  for (const [status, role] of [
    ["paused", "admin"],
    ["paused", "member"],
    ["active", "owner"],
    ["provisioning", "owner"],
    ["expired", "owner"],
  ])
    expect(
      resubscribeRow(group(status!, role!), billing(false), start),
    ).toBeNull();
});

function presenter() {
  const log: string[] = [];
  const fake: ActionPresenter = {
    sheet: noop,
    alert: (title, buttons, message) =>
      log.push(
        `${title}: ${message ?? ""} [${buttons.map((b) => b.text).join("|")}]`,
      ),
    share: noop,
  };
  return { fake, log };
}

test("each way a resubscribe ends is said in a native alert, nothing when the person cancelled, and a failed request says why", async () => {
  const outcomes: ResubscribeOutcome[] = [
    { kind: "resubscribed" },
    { kind: "pending" },
    { kind: "not_billable" },
    { kind: "already_subscribed" },
    { kind: "unavailable" },
    { kind: "failed" },
    { kind: "refused", reason: "not_owner" } as never,
  ];
  for (const outcome of outcomes) {
    const told = presenter();
    const ids: string[] = [];
    await resubscribeAndTell(
      {
        resubscribe: (groupId: string) => {
          ids.push(groupId);
          return Promise.resolve(outcome);
        },
        resubscribeWords: (done: r<ResubscribeOutcome>) =>
          resubscribeText(done, "ios"),
      },
      "group-1",
      told.fake,
    );
    expect(ids).toEqual(["group-1"]);
    expect(told.log).toEqual([
      `Resubscribe: ${resubscribeText(outcome, "ios")} [OK]`,
    ]);
    expect(told.log[0]).not.toBe("Resubscribe:  [OK]");
  }
  const cancelled = presenter();
  await resubscribeAndTell(
    {
      resubscribe: () => Promise.resolve({ kind: "cancelled" }),
      resubscribeWords: (done: r<ResubscribeOutcome>) =>
        resubscribeText(done, "android"),
    },
    "group-1",
    cancelled.fake,
  );
  expect(cancelled.log).toEqual([]);
  const failed = presenter();
  await resubscribeAndTell(
    {
      resubscribe: () => Promise.reject(new Error("offline")),
      resubscribeWords: () => "",
    },
    "group-1",
    failed.fake,
  );
  expect(failed.log).toEqual([
    "Resubscribe: Could not reach the Space service. Try again. [OK]",
  ]);
});

function confirmRun(confirmation: r<Confirmation>, label: string, typed = "") {
  confirmation.actions.find((action) => action.label === label)?.run(typed);
}

test("every change to a member asks first, in words that say what is lost or given, and runs only when confirmed", () => {
  const ran: string[] = [];
  const remove = removeMemberQuestion("Ben", () => ran.push("remove"));
  expect(remove).toMatchObject({
    title: "Remove Ben from the Space?",
    message: "They lose access to the Space's shared memories.",
  });
  expect(remove.actions).toHaveLength(1);
  expect(remove.actions[0]).toMatchObject({
    label: "Remove",
    tone: "destructive",
  });
  expect(ran).toEqual([]);
  confirmRun(remove, "Remove");
  const admin = changeRoleQuestion("Ben", "admin", () => ran.push("admin"));
  expect(admin.title).toBe("Make Ben an admin?");
  expect(admin.message).toContain("invite and remove members");
  expect(admin.actions[0]).toMatchObject({ label: "Make admin" });
  expect(admin.actions[0]?.tone).toBeUndefined();
  confirmRun(admin, "Make admin");
  const member = changeRoleQuestion("Ada", "member", () => ran.push("member"));
  expect(member.title).toBe("Make Ada a member?");
  expect(member.actions[0]?.label).toBe("Make member");
  confirmRun(member, "Make member");
  const link = revokeLinkQuestion(() => ran.push("link"));
  expect(link.title).toBe("Revoke this invite link?");
  expect(link.message).toContain("people it already let in stay");
  expect(link.actions[0]).toMatchObject({
    label: "Revoke",
    tone: "destructive",
  });
  confirmRun(link, "Revoke");
  const invitation = revokeInvitationQuestion(() => ran.push("invitation"));
  expect(invitation.title).toBe("Revoke this invitation?");
  expect(invitation.actions[0]).toMatchObject({
    label: "Revoke",
    tone: "destructive",
  });
  confirmRun(invitation, "Revoke");
  expect(ran).toEqual(["remove", "admin", "member", "link", "invitation"]);
  for (const asked of [remove, admin, member, link, invitation])
    expect(`${asked.title} ${asked.message ?? ""}`).not.toMatch(/paid group/iu);
});

test("leaving asks what leaves the phone, deleting asks what every member loses, and each names the Space", () => {
  const ran: string[] = [];
  const leave = leaveQuestion("Family", () => ran.push("leave"));
  expect(leave).toMatchObject({
    title: "Leave Family?",
    message: "Its shared memories are removed from this phone.",
  });
  expect(leave.actions[0]).toMatchObject({
    label: "Leave",
    tone: "destructive",
  });
  const remove = deleteSpaceQuestion("Family", () => ran.push("delete"));
  expect(remove.title).toBe("Delete Family?");
  expect(remove.message).toContain("every member");
  expect(remove.actions[0]).toMatchObject({
    label: "Delete for everyone",
    tone: "destructive",
  });
  confirmRun(leave, "Leave");
  confirmRun(remove, "Delete for everyone");
  expect(ran).toEqual(["leave", "delete"]);
});

test("a tap on a member lists the changes the viewer may make, none run before its confirmation", () => {
  const log: string[] = [];
  const changes = {
    ask: (confirmation: r<Confirmation>) => {
      log.push(`ask ${confirmation.title}`);
      confirmation.actions[0]?.run("");
    },
    setRole: (member: r<{ name: string }>, role: string) =>
      log.push(`role ${member.name} ${role}`),
    remove: (member: r<{ name: string }>) => log.push(`remove ${member.name}`),
  };
  const [, ada, ben] = ownerRows;
  const adaActions = memberActions(ada!, changes);
  expect(adaActions.map((action) => action.label)).toEqual([
    "Make member",
    "Remove from Space",
  ]);
  expect(adaActions.map((action) => action.destructive === true)).toEqual([
    false,
    true,
  ]);
  expect(log).toEqual([]);
  adaActions[0]!.onPress();
  adaActions[1]!.onPress();
  expect(log).toEqual([
    "ask Make Ada a member?",
    "role Ada member",
    "ask Remove Ada from the Space?",
    "remove Ada",
  ]);
  expect(memberActions(ben!, changes).map((action) => action.label)).toEqual([
    "Make admin",
    "Remove from Space",
  ]);
  // The owner's own row has no change; an admin removes a member but gives no role.
  expect(memberActions(ownerRows[0]!, changes)).toEqual([]);
  const adminOfBen = memberRow(MEMBERS[2], {
    role: "admin",
    expired: false,
    selfId: "ada",
  });
  expect(
    memberActions(adminOfBen, changes).map((action) => action.label),
  ).toEqual(["Remove from Space"]);
  // An expired Space can no longer be changed.
  const expired = memberRow(MEMBERS[2], {
    role: "owner",
    expired: true,
    selfId: "owner",
  });
  expect(memberActions(expired, changes)).toEqual([]);
});

test("the owner chooses the role with the invite button, an admin has only members to invite, and an empty address invites no one", () => {
  const invited: string[] = [];
  const invite = (email: string, role: string) =>
    invited.push(`${email} ${role}`);
  const owner = inviteByEmailPrompt(true, invite as never);
  expect(owner).toMatchObject({ title: "Invite by email" });
  expect(owner.field).toEqual({
    label: "Email to invite",
    autoCapitalize: "none",
  });
  expect(owner.actions.map((action) => action.label)).toEqual([
    "Invite as member",
    "Invite as admin",
  ]);
  confirmRun(owner, "Invite as member", " mei@example.com ");
  confirmRun(owner, "Invite as admin", "ada@example.com");
  const admin = inviteByEmailPrompt(false, invite as never);
  expect(admin.actions.map((action) => action.label)).toEqual(["Invite"]);
  confirmRun(admin, "Invite", "ben@example.com");
  confirmRun(admin, "Invite", "   ");
  expect(invited).toEqual([
    "mei@example.com member",
    "ada@example.com admin",
    "ben@example.com member",
  ]);
});

test("the caption says what the selection means or why it is not known, and an empty list says why", () => {
  const selection = (
    mode: "all" | "explicit",
    keys: readonly string[],
    complete: boolean,
  ) => ({
    kind: "ready" as const,
    selection: { mode, accessEpoch: 1, keys: new Set(keys), complete },
  });
  expect(chatsCaption({ kind: "loading" }, false)).toBe(
    "Reading this Space's chats…",
  );
  expect(chatsCaption({ kind: "changed" }, false)).toBe(
    "Reading this Space's chats…",
  );
  expect(chatsCaption({ kind: "not_authorized" }, false)).toBe(
    "You no longer have access to this Space.",
  );
  expect(chatsCaption({ kind: "loading" }, true)).toBe(
    "Could not read this Space's chats.",
  );
  expect(chatsCaption(selection("all", [], true), false)).toBe(
    "Select All: every chat on this phone is shared, including chats found later. Removing one chat switches to the chats chosen now, and new chats stop joining.",
  );
  expect(chatsCaption(selection("explicit", ["a", "b"], true), false)).toBe(
    "Only the chosen chats are shared. New chats do not join.",
  );
  expect(chatsCaption(selection("explicit", ["a"], false), false)).toBe(
    "Only the chosen chats are shared. New chats do not join. Reading more of the Space's chats…",
  );
  expect(emptyText(true, "")).toBe("Reading chats…");
  expect(emptyText(false, "")).toBe("No chats on this phone yet.");
  expect(emptyText(false, "tan")).toBe("No chats match your search.");
});

const section = (name: string) =>
  readFileSync(
    fileURLToPath(
      new URL(
        `../../../packages/client/messenger/src/features/groups/components/space/${name}`,
        import.meta.url,
      ),
    ),
    "utf8",
  );

test("every way to share an invitation sends the same message: who invites to what, with the link", () => {
  const sent: string[] = [];
  const presenter: ActionPresenter = {
    sheet: noop,
    alert: noop,
    share: (message) => sent.push(message),
  };
  const token = "Zz9_-".repeat(8) + "abc";
  shareInvite(presenter, "Family", token);
  expect(sent).toEqual([
    `Join “Family” on telephone.computer: telephone-computer://join/${token}`,
  ]);
  expect(sent[0]).toBe(inviteMessage("Family", token));
  // The invite link's, the email invitation's and the codes issued with the Space all go through it,
  // never as a bare code and never through a message of their own.
  for (const file of [
    "InviteLinkSection.tsx",
    "InviteSection.tsx",
    "IssuedInvitations.tsx",
  ]) {
    const source = section(file);
    expect(source).toContain("shareInvite(nativeActions,");
    expect(source).not.toContain("Share.share");
    expect(source).not.toContain("nativeActions.share(");
    expect(source).not.toContain("inviteMessage");
  }
});
