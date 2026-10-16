import { View } from "react-native";
import { Avatar } from "../../../../ui/components/Avatar";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { RowAction } from "../../../../ui/components/RowAction";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { MemberRow } from "../../members";

export type MembersViewProps = {
  /** Why the list is not shown yet, and the way to try again. */
  state: "loading" | "failed" | "ready";
  onRetry: () => void;
  rows: readonly r<MemberRow>[];
  /** A further page of members exists. */
  more: { loading: boolean; onLoad: () => void } | null;
  busy: boolean;
  onRole: (member: r<MemberRow>) => void;
  onRemove: (member: r<MemberRow>) => void;
  /** The answer to the last change, or "". */
  status: string;
};

function MemberItem(
  props: r<{
    row: MemberRow;
    busy: boolean;
    onRole: (member: r<MemberRow>) => void;
    onRemove: (member: r<MemberRow>) => void;
  }>,
) {
  const { row } = props;
  return (
    <ListRow
      title={row.name}
      subtitle={row.subtitle}
      leading={<Avatar name={row.name} seed={row.memberTenantId} size={40} />}
      trailing={
        <View style={{ flexDirection: "row" }}>
          {row.makeRole !== null && (
            <RowAction
              label={row.makeRole === "admin" ? "Make admin" : "Make member"}
              accessibilityLabel={`${row.makeRole === "admin" ? "Make admin" : "Make member"}: ${row.name}`}
              disabled={props.busy}
              onPress={() => props.onRole(row)}
            />
          )}
          {row.removable && (
            <RowAction
              label="Remove"
              accessibilityLabel={`Remove ${row.name} from the Space`}
              destructive
              disabled={props.busy}
              onPress={() => props.onRemove(row)}
            />
          )}
        </View>
      }
    />
  );
}

/** The Space's members, newest first, with the actions the viewer's role allows. */
export function MembersView(props: r<MembersViewProps>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <SectionHeader title="Members" />
      <ListGroup inset="app">
        {props.state === "loading" && <ListRow title="Reading members…" />}
        {props.state === "failed" && (
          <ListRow title="Could not read the members." />
        )}
        {props.state === "failed" && (
          <ListRow tinted title="Try again" onPress={props.onRetry} />
        )}
        {props.rows.map((row: r<MemberRow>) => (
          <MemberItem
            key={row.memberTenantId}
            row={row}
            busy={props.busy}
            onRole={props.onRole}
            onRemove={props.onRemove}
          />
        ))}
        {props.more !== null && (
          <ListRow
            tinted
            title={
              props.more.loading ? "Reading members…" : "Show more members"
            }
            disabled={props.more.loading}
            onPress={props.more.onLoad}
          />
        )}
      </ListGroup>
      {props.status !== "" && (
        <View
          style={{
            marginTop: theme.space.sm,
            paddingHorizontal: theme.space.xs,
          }}
        >
          <Text role="caption" color="error">
            {props.status}
          </Text>
        </View>
      )}
    </View>
  );
}
