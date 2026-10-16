import { View } from "react-native";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { RowAction } from "../../../../ui/components/RowAction";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { LinkRow } from "../../invite-links";

export type InviteLinkViewProps = {
  /** Why the list is not shown yet, and the way to try again. */
  state: "loading" | "failed" | "ready";
  onRetry: () => void;
  /** This phone holds a link's token, so the owner can share it now. */
  shareable: boolean;
  onShare: () => void;
  /** The links that can still admit people, newest first. */
  rows: readonly r<LinkRow>[];
  /** A further page of links exists. */
  more: { loading: boolean; onLoad: () => void } | null;
  /** A link is being made or revoked. */
  busy: boolean;
  onCreate: () => void;
  onRevoke: (linkId: string) => void;
  /** The answer to the last try, or "". */
  status: string;
};

const FOOTER =
  "Anyone with the link can join as a member until it expires or is full. Revoke a link to stop it; the people it already let in stay.";

/**
 * The Space's invite links for the owner or an admin: make one and share it,
 * or revoke one. A link's token is shown once, so only the link made on this
 * phone since the screen opened can be shared again; the rest can be revoked.
 */
export function InviteLinkView(props: r<InviteLinkViewProps>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg, gap: theme.space.md }}>
      <SectionHeader title="Invite link" />
      <ListGroup inset="icon" footer={FOOTER}>
        {props.shareable && (
          <ListRow
            title="Share invite link"
            subtitle="Send it in any app"
            leading={<IconTile icon="link" tone="tint" />}
            trailing={<RowAction label="Share" onPress={props.onShare} />}
          />
        )}
        <ListRow
          tinted
          title="Create invite link"
          leading={<IconTile icon="add" tone="tint" />}
          disabled={props.busy}
          onPress={props.onCreate}
        />
      </ListGroup>
      {(props.state !== "ready" || props.rows.length > 0) && (
        <ListGroup inset="icon">
          {props.state === "loading" && (
            <ListRow title="Reading invite links…" />
          )}
          {props.state === "failed" && (
            <ListRow title="Could not read the invite links." />
          )}
          {props.state === "failed" && (
            <ListRow tinted title="Try again" onPress={props.onRetry} />
          )}
          {props.rows.map((row: r<LinkRow>) => (
            <ListRow
              key={row.linkId}
              title="Invite link"
              subtitle={row.subtitle}
              leading={<IconTile icon="link" tone="muted" />}
              trailing={
                <RowAction
                  label="Revoke"
                  accessibilityLabel={row.revokeLabel}
                  destructive
                  disabled={props.busy}
                  onPress={() => props.onRevoke(row.linkId)}
                />
              }
            />
          ))}
          {props.more !== null && (
            <ListRow
              tinted
              title={props.more.loading ? "Reading links…" : "Show more links"}
              disabled={props.more.loading}
              onPress={props.more.onLoad}
            />
          )}
        </ListGroup>
      )}
      {props.status !== "" && (
        <View style={{ paddingHorizontal: theme.space.xs }}>
          <Text role="caption" color="error">
            {props.status}
          </Text>
        </View>
      )}
    </View>
  );
}
