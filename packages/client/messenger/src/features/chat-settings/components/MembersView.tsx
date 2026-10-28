import type { ReadConnection } from "../../../native/read-model";
import { FormRow, PagedSection, type PagedSectionProps } from "../../../ui";
import { useMediaImage } from "../../media/api";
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
  /** The connection that holds the chat, which the members' photos are read through; null when it has none. */
  connection: r<ReadConnection> | null;
  /** The signed-in person's name for their own avatar: their row says "You" and draws the plate Chats' bar draws. */
  selfName: string | null;
};

/** What a member's row will be while the list is read: their avatar, name and role. */
const MEMBER_ROWS = {
  leading: "avatar",
  subtitle: true,
  rows: 3,
  label: "Loading members",
} as const;

/**
 * One member: their photo when the phone holds it (read as the chat list reads a chat's), else their monogram, and for
 * the signed-in person the account's own avatar (the plate in Chats' bar), never the pronoun's initial.
 */
function MemberRowView(
  props: r<{
    member: MemberRow;
    connection: r<ReadConnection> | null;
    selfName: string | null;
  }>,
) {
  const { member } = props;
  const image = useMediaImage(props.connection, member.avatar);
  const name = member.self ? (props.selfName ?? member.name) : member.name;
  return (
    <FormRow
      title={member.name}
      subtitle={member.role}
      leading={{
        kind: "avatar",
        name,
        ...(image.uri === null ? {} : { photo: image.uri }),
        onPhotoError: image.onError,
      }}
    />
  );
}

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
      leadingColumn="avatar"
      noun="members"
      empty="No members yet."
      read={props.read}
      skeleton={skeleton}
      item={(member: r<MemberRow>) => (
        <MemberRowView
          key={member.userId}
          member={member}
          connection={props.connection}
          selfName={props.selfName}
        />
      )}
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
