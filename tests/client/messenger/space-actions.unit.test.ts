import { expect, test } from "bun:test";
import "./ui.support";
import { answer, asked } from "./space-native.support";
import {
  chatsCaption,
  emptyText,
} from "../../../packages/client/messenger/src/features/groups/components/space/chats-text";
import {
  askFirst,
  changeRoleQuestion,
  deleteSpaceQuestion,
  leaveQuestion,
  removeMemberQuestion,
  revokeLinkQuestion,
} from "../../../packages/client/messenger/src/features/groups/components/space/confirmations";
import { shareInvite } from "../../../packages/client/messenger/src/features/groups/components/space/share";
import { inviteMessage } from "../../../packages/client/messenger/src/features/groups/invite-link";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chooseMemberAction } from "../../../packages/client/messenger/src/features/groups/components/space/member-actions";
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
import type { ActionPresenter } from "../../../packages/client/messenger/src/ui/form/actions";
import type { Confirmation } from "../../../packages/client/messenger/src/ui/form/confirm";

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

/** A stand-in for the app's dialog that says how something ended: what it was told, as "title: message". */
function teller() {
  const log: string[] = [];
  return {
    tell: (title: string, message: string) => log.push(`${title}: ${message}`),
    log,
  };
}

test("each way a resubscribe ends is said in the app's dialog, nothing when the person cancelled, and a failed request says why", async () => {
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
    const told = teller();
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
      told.tell,
    );
    expect(ids).toEqual(["group-1"]);
    expect(told.log).toEqual([
      `Resubscribe: ${resubscribeText(outcome, "ios")}`,
    ]);
    expect(told.log[0]).not.toBe("Resubscribe: ");
  }
  const cancelled = teller();
  await resubscribeAndTell(
    {
      resubscribe: () => Promise.resolve({ kind: "cancelled" }),
      resubscribeWords: (done: r<ResubscribeOutcome>) =>
        resubscribeText(done, "android"),
    },
    "group-1",
    cancelled.tell,
  );
  expect(cancelled.log).toEqual([]);
  const failed = teller();
  await resubscribeAndTell(
    {
      resubscribe: () => Promise.reject(new Error("offline")),
      resubscribeWords: () => "",
    },
    "group-1",
    failed.tell,
  );
  expect(failed.log).toEqual([
    "Resubscribe: Could not reach the Space service. Try again.",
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
  expect(ran).toEqual(["remove", "admin", "member", "link"]);
  for (const asked of [remove, admin, member, link])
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

test("a tap on a member lists the changes the viewer may make, none run before its confirmation", async () => {
  const log: string[] = [];
  const changes = {
    ask: askFirst,
    setRole: (member: r<{ name: string }>, role: string) =>
      log.push(`role ${member.name} ${role}`),
    remove: (member: r<{ name: string }>) => log.push(`remove ${member.name}`),
  };
  /** What the list offers for a member, as its labels; the list is closed again. */
  const offered = async (member: Parameters<typeof chooseMemberAction>[0]) => {
    asked.length = 0;
    chooseMemberAction(member, changes);
    const labels = (asked[0]?.choices ?? []).map((choice) => choice.label);
    await answer(null);
    return labels;
  };
  const [owner, ada, ben] = ownerRows;
  expect(await offered(ada!)).toEqual(["Make member", "Remove from Space"]);
  expect(log).toEqual([]);
  // Make member asks first, then runs.
  asked.length = 0;
  chooseMemberAction(ada!, changes);
  await answer("Make member");
  expect(asked[1]?.title).toBe("Make Ada a member?");
  expect(log).toEqual([]);
  await answer(asked[1]!.choices[0]!.label);
  expect(log).toEqual(["role Ada member"]);
  expect(await offered(ben!)).toEqual(["Make admin", "Remove from Space"]);
  // The owner's own row has no change; an admin removes a member but gives no role.
  expect(await offered(owner!)).toEqual([]);
  const adminOfBen = memberRow(MEMBERS[2], {
    role: "admin",
    expired: false,
    selfId: "ada",
  });
  expect(await offered(adminOfBen)).toEqual(["Remove from Space"]);
  // An expired Space can no longer be changed.
  const expired = memberRow(MEMBERS[2], {
    role: "owner",
    expired: true,
    selfId: "owner",
  });
  expect(await offered(expired)).toEqual([]);
});

test("a confirmation is asked in the app's dialog, in its words, and runs only when the person goes ahead", async () => {
  asked.length = 0;
  const ran: string[] = [];
  askFirst(removeMemberQuestion("Ben", () => ran.push("remove")));
  expect(asked).toEqual([
    {
      title: "Remove Ben from the Space?",
      message: "They lose access to the Space's shared memories.",
      choices: [{ label: "Remove", tone: "destructive" }],
      cancel: "Cancel",
    },
  ]);
  await answer(null);
  expect(ran).toEqual([]);
  askFirst(leaveQuestion("Family", () => ran.push("leave")));
  await answer("Leave");
  expect(ran).toEqual(["leave"]);
});

test("a tap on a member offers their changes in the app's dialog, titled with their name, a loss in red, each asking its confirmation", async () => {
  asked.length = 0;
  const log: string[] = [];
  const changes = {
    ask: askFirst,
    setRole: (member: r<{ name: string }>, role: string) =>
      log.push(`role ${member.name} ${role}`),
    remove: (member: r<{ name: string }>) => log.push(`remove ${member.name}`),
  };
  const [, ada] = ownerRows;
  chooseMemberAction(ada!, changes);
  expect(asked[0]).toMatchObject({
    title: "Ada",
    choices: [
      { label: "Make member", tone: "default" },
      { label: "Remove from Space", tone: "destructive" },
    ],
  });
  await answer("Remove from Space");
  expect(asked[1]?.title).toBe("Remove Ada from the Space?");
  expect(log).toEqual([]);
  await answer("Remove");
  expect(log).toEqual(["remove Ada"]);
  // Cancelling the list changes nothing and asks nothing more.
  chooseMemberAction(ada!, changes);
  await answer(null);
  expect(asked).toHaveLength(3);
  expect(log).toEqual(["remove Ada"]);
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
  // The invite page's link, on a Space and in the new Space flow, goes through it (`shareInviteNow` hands it
  // the system's share sheet), never through a message of its own.
  expect(section("system.ts")).toContain("shareInvite(nativeActions,");
  for (const file of [
    "../../hooks/useSpaceInvitePage.ts",
    "../../hooks/useInviteDraft.ts",
  ]) {
    const source = section(file);
    expect(source).toContain("shareInviteNow(");
    expect(source).not.toContain("Share.share");
    expect(source).not.toContain("nativeActions.share(");
    expect(source).not.toContain("inviteMessage");
  }
});
