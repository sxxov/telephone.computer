import { useRememberedShape } from "../../../last-known";
import { PagedSection, type PagedSectionProps } from "../../../../ui";
import type { MemberRow } from "../../members";

export type MembersViewProps = {
  /** The members read a page at a time, newest first, as rows. */
  read: PagedSectionProps<MemberRow>["read"];
  /** Opens what the viewer may do with a member (a tap on the row). */
  onMember: (member: r<MemberRow>) => void;
  /** Asks to remove a member (the iOS swipe): the screen confirms first. */
  onRemove: (member: r<MemberRow>) => void;
  /** What the last change failed with or was refused for, or "". */
  status: string;
  /** Opens the invite page (C137), for the owner or an admin of a Space that can admit people; null otherwise. */
  onInvite: (() => void) | null;
  /** The name this Space's members' row count is kept under, so the next opening draws as many placeholders (C146). */
  remember: string;
};

/** What a member's row will be while the members are read: the avatar, the name and the role line (OWN-6). */
const MEMBER_ROWS = {
  leading: "avatar",
  subtitle: true,
  rows: 1,
  label: "Loading members",
} as const;

/** Whether the viewer may do anything with this member. */
function actionable(member: r<MemberRow>): boolean {
  return member.makeRole !== null || member.removable;
}

/**
 * The Space's members, newest first, under the one "Invite people" row that
 * opens the invite page (C137). A member the viewer can change opens the
 * list of what they may do, and one they may remove has Remove on an iOS
 * swipe too. The list is read a page at a time
 * (`PagedSection`), and what the last change failed with is said under it.
 */
export function MembersView(props: r<MembersViewProps>) {
  const { onInvite } = props;
  return (
    <PagedSection
      title="Members"
      leadingColumn="avatar"
      read={props.read}
      skeleton={useRememberedShape(MEMBER_ROWS, props.remember, props.read)}
      noun="members"
      empty="No members yet."
      {...(onInvite === null
        ? {}
        : {
            lead: {
              title: "Invite people",
              leading: { kind: "tile", icon: "invite", tone: "accent" },
              trailing: { kind: "chevron" },
              onPress: onInvite,
            },
          })}
      {...(props.status === ""
        ? {}
        : { callout: { tone: "destructive", body: props.status } })}
      row={(member: r<MemberRow>) => ({
        key: member.memberTenantId,
        title: member.name,
        subtitle: member.subtitle,
        leading: { kind: "avatar", name: member.name },
        ...(member.removable
          ? {
              swipe: [
                {
                  label: "Remove",
                  tone: "destructive",
                  onPress: () => props.onRemove(member),
                },
              ],
            }
          : {}),
        ...(actionable(member)
          ? {
              onPress: () => props.onMember(member),
              accessibilityLabel: `${member.name}, ${member.subtitle}. Opens what you can do`,
            }
          : { accessibilityLabel: `${member.name}, ${member.subtitle}` }),
      })}
    />
  );
}
