import { Avatar } from "../../../ui/components/Avatar";
import { useTheme } from "../../../ui/theme/useTheme";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import type { MemberRow } from "../members";
import { readsMoreOnAppear, type More } from "../paging";
import { reading, showMore } from "../../../lib/copy";

export type MembersViewProps = {
  rows: readonly r<MemberRow>[];
  /** How many people the group has, which "View all" names; null until read. */
  total: number | null;
  /** More members than the rows show can be opened. */
  canViewAll: boolean;
  /** The next page of members, once everyone is being listed; null otherwise. */
  more: More | null;
  onViewAll: () => void;
};

/**
 * A group's people (ui.md 3.5): a row each with an avatar, their name and
 * their role, admins first, then "View all" until the list is open. An open
 * list is drawn by the form as it scrolls and read a page at a time: on iOS the
 * last row reads the next page as it comes into view, on Android a "Show more
 * members" row does, so a group of thousands costs only what is shown.
 */
export function MembersView(props: r<MembersViewProps>) {
  const ios = useTheme().platform === "ios";
  const { more } = props;
  return (
    <FormSection title="Members">
      {props.rows.map((row: r<MemberRow>, index: number) => (
        <FormRow
          key={row.userId}
          title={row.name}
          subtitle={row.role}
          leading={<Avatar name={row.name} seed={row.userId} size={40} />}
          {...readsMoreOnAppear(ios, index, props.rows.length, more)}
        />
      ))}
      {props.canViewAll && (
        <FormRow
          title={
            props.total === null
              ? "View all"
              : `View all ${String(props.total)}`
          }
          tone="tint"
          onPress={props.onViewAll}
        />
      )}
      {!ios && more !== null && (
        <FormRow
          title={more.loading ? reading("members") : showMore("members")}
          tone="tint"
          busy={more.loading}
          disabled={more.loading}
          onPress={more.onLoad}
        />
      )}
    </FormSection>
  );
}
