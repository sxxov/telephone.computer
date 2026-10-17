import type { Confirmation } from "../../../../ui/form/confirm";
import type { RowAction } from "../../../../ui/form/actions";
import type { MemberRow } from "../../members";
import { changeRoleQuestion, removeMemberQuestion } from "./confirmations";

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
export function memberActions(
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
