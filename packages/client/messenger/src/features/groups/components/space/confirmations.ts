import type { Confirmation } from "../../../../ui/form/confirm";
import { deleteQuestion } from "../../text";

/** The question before a member is removed: they lose the Space's shared memories. */
export function removeMemberQuestion(
  name: string,
  run: () => void,
): Confirmation {
  return {
    title: `Remove ${name} from the Space?`,
    message: "They lose access to the Space's shared memories.",
    actions: [{ label: "Remove", tone: "destructive", run }],
  };
}

/** The question before a role changes: an admin can invite and remove people and change the chats. */
export function changeRoleQuestion(
  name: string,
  role: "admin" | "member",
  run: () => void,
): Confirmation {
  return role === "admin"
    ? {
        title: `Make ${name} an admin?`,
        message:
          "Admins can invite and remove members and change which chats the Space shares.",
        actions: [{ label: "Make admin", run }],
      }
    : {
        title: `Make ${name} a member?`,
        message:
          "They can no longer invite or remove people or change the Space's chats.",
        actions: [{ label: "Make member", run }],
      };
}

/** The question before the invite link stops working. */
export function revokeLinkQuestion(run: () => void): Confirmation {
  return {
    title: "Revoke this invite link?",
    message:
      "It stops working for anyone who has not joined yet. The people it already let in stay.",
    actions: [{ label: "Revoke", tone: "destructive", run }],
  };
}

/** The question before an email invitation's code stops working. */
export function revokeInvitationQuestion(run: () => void): Confirmation {
  return {
    title: "Revoke this invitation?",
    message:
      "Its code stops working, so the person can no longer join with it.",
    actions: [{ label: "Revoke", tone: "destructive", run }],
  };
}

/** The question before the viewer leaves a Space: its memories leave this phone. */
export function leaveQuestion(name: string, run: () => void): Confirmation {
  return {
    title: `Leave ${name}?`,
    message: "Its shared memories are removed from this phone.",
    actions: [{ label: "Leave", tone: "destructive", run }],
  };
}

/** The question before the owner deletes a Space for every member. */
export function deleteSpaceQuestion(
  name: string,
  run: () => void,
): Confirmation {
  return {
    title: `Delete ${name}?`,
    message: deleteQuestion(name),
    actions: [{ label: "Delete for everyone", tone: "destructive", run }],
  };
}

/**
 * The prompt that asks for an address to invite. The owner chooses the role
 * with the button; an admin can only invite members, so has one.
 */
export function inviteByEmailPrompt(
  owner: boolean,
  invite: (email: string, role: "admin" | "member") => void,
): Confirmation {
  const send = (role: "admin" | "member") => (text: string) => {
    if (text.trim() !== "") invite(text.trim(), role);
  };
  return {
    title: "Invite by email",
    message: "They join with the code you send them.",
    field: { label: "Email to invite", autoCapitalize: "none" },
    actions: owner
      ? [
          { label: "Invite as member", run: send("member") },
          { label: "Invite as admin", run: send("admin") },
        ]
      : [{ label: "Invite", run: send("member") }],
  };
}
