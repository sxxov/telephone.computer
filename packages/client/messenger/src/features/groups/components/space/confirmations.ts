import { dialogs } from "../../../../ui/overlays/dialogs";
import { deleteQuestion } from "../../text";

/** One thing the person can choose in a confirmation. */
type ConfirmAction = {
  label: string;
  /** `destructive` is a loss the dialog asks about: red. */
  tone?: "default" | "destructive";
  /** Runs after the dialog closes, with the text typed in its field ("" without one). */
  run: (text: string) => void;
};

/** A question the screen asks before a change that cannot be undone or that gives someone more power. */
export type Confirmation = {
  title: string;
  message?: string;
  actions: readonly ConfirmAction[];
};

/**
 * Asks a confirmation in the app's dialog (`dialogs`, drawn by the host at
 * the root) and runs the action the person takes; cancelling runs nothing.
 */
export function askFirst(confirmation: r<Confirmation>): void {
  void dialogs
    .choose({
      title: confirmation.title,
      ...(confirmation.message === undefined
        ? {}
        : { message: confirmation.message }),
      choices: confirmation.actions.map((action, index: number) => ({
        key: String(index),
        label: action.label,
        ...(action.tone === undefined ? {} : { tone: action.tone }),
      })),
    })
    .then((key: string | null) => {
      if (key !== null) confirmation.actions[Number(key)]?.run("");
    });
}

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
