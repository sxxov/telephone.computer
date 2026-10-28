import { FormRow, PagedSection, type PagedSectionProps } from "../../../ui";
import { useRememberedShape } from "../../last-known";
import type { MemberRow } from "../members";

export type MembersViewProps = {
  /** The members shown, read a page at a time once everyone is being listed. */
  read: PagedSectionProps<MemberRow>["read"];
  /** How many people the group has, which "View all" names; null until read. */
  total: number | null;
  /** More members than the rows show can be opened. */
  canViewAll: boolean;
  onViewAll: () => void;
  /** The name this group's row count is kept under, so the next opening draws as many placeholders (C146). */
  remember: string;
};

/** What a member's row will be while the list is read: their avatar, name and role. */
const MEMBER_ROWS = {
  leading: "avatar",
  subtitle: true,
  rows: 3,
  label: "Loading members",
} as const;

/**
 * A group's people (ui.md 3.5): a row each with an avatar, their name and
 * their role, admins first, then "View all" until the list is open. An open
 * list is a paged section, so a group of thousands costs only what is shown.
 */
export function MembersView(props: r<MembersViewProps>) {
  const skeleton = useRememberedShape(MEMBER_ROWS, props.remember, props.read);
  return (
    <PagedSection
      title="Members"
      noun="members"
      empty="No members yet."
      read={props.read}
      skeleton={skeleton}
      row={(member: r<MemberRow>) => ({
        key: member.userId,
        title: member.name,
        subtitle: member.role,
        leading: { kind: "avatar", name: member.name },
      })}
      after={
        props.canViewAll ? (
          <FormRow
            title={
              props.total === null
                ? "View all"
                : `View all ${String(props.total)}`
            }
            onPress={props.onViewAll}
          />
        ) : null
      }
    />
  );
}
