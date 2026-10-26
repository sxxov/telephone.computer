import { dialogs } from "../../../../ui/overlays/dialogs";
import type { MemberRow } from "../../members";
import {
  changeRoleQuestion,
  removeMemberQuestion,
  type Confirmation,
} from "./confirmations";

/** One choice in the list a tap on a member opens. */
type RowAction = {
  label: string;
  /** Drawn red, and last: the choice loses something. */
  destructive?: boolean;
  onPress: () => void;
};

/** What a member's row can do, and the changes it asks for. */
type Changes = {
  /** Asks the screen's confirmation. */
  ask: (confirmation: r<Confirmation>) => void;
  setRole: (member: r<MemberRow>, role: "admin" | "member") => void;
  remove: (member: r<MemberRow>) => void;
};

/**
 * The choices the viewer has for a member, in the list a tap on the row opens:
 * the role the owner can give instead, and Remove, which is destructive. None
 * runs by itself: each asks its confirmation first.
 */
function memberActions(
  member: r<MemberRow>,
  changes: r<Changes>,
): readonly RowAction[] {
  const actions: RowAction[] = [];
  const role = member.makeRole;
  if (role !== null)
    actions.push({
      label: role === "admin" ? "Make admin" : "Make member",
      onPress: () =>
        changes.ask(
          changeRoleQuestion(member.name, role, () =>
            changes.setRole(member, role),
          ),
        ),
    });
  if (member.removable)
    actions.push({
      label: "Remove from Space",
      destructive: true,
      onPress: () =>
        changes.ask(
          removeMemberQuestion(member.name, () => changes.remove(member)),
        ),
    });
  return actions;
}

/**
 * Offers what the viewer may do with a member in the app's dialog, titled
 * with their name, and runs the choice taken (which asks its own
 * confirmation). A loss is drawn in the destructive tone.
 */
export function chooseMemberAction(
  member: r<MemberRow>,
  changes: r<Changes>,
): void {
  const actions = memberActions(member, changes);
  void dialogs
    .choose({
      title: member.name,
      choices: actions.map((action: r<RowAction>, index: number) => ({
        key: String(index),
        label: action.label,
        ...(action.destructive === true
          ? { tone: "destructive" as const }
          : {}),
      })),
    })
    .then((key: string | null) => {
      if (key !== null) actions[Number(key)]?.onPress();
    });
}
