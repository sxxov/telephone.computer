import { Avatar } from "../../../ui/components/Avatar";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import type { MemberRow } from "../members";
import { Block } from "./Block";

export type MembersGroupProps = {
  rows: readonly MemberRow[];
  /** How many people the group has, which "View all" names; null until read. */
  total: number | null;
  /** More members than the rows show can be opened. */
  canViewAll: boolean;
  /** The rest are being read. */
  loadingMore: boolean;
  onViewAll: () => void;
};

/**
 * A group's people (ui.md 3.5): a row each with an avatar, their name and
 * their role, admins first, then "View all" until every member is listed.
 */
export function MembersGroup(props: r<MembersGroupProps>) {
  return (
    <Block>
      <ListGroup inset="avatar">
        {props.rows.map((row: r<MemberRow>) => (
          <ListRow
            key={row.userId}
            title={row.name}
            subtitle={row.role}
            leading={<Avatar name={row.name} seed={row.userId} size={40} />}
          />
        ))}
        {props.canViewAll && (
          <ListRow
            title={
              props.total === null
                ? "View all"
                : `View all ${String(props.total)}`
            }
            tinted
            disabled={props.loadingMore}
            onPress={props.onViewAll}
          />
        )}
      </ListGroup>
    </Block>
  );
}
