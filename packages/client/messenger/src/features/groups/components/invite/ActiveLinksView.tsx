import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import type { LinkRow } from "../../invite-links";
import { reading, showMore } from "../../../../lib/copy";

export type ActiveLinksViewProps = {
  /** The links that can still admit people, newest first. */
  rows: readonly r<LinkRow>[];
  /** A further page of links exists. */
  more: { loading: boolean; onLoad: () => void } | null;
  /** A link is being revoked. */
  busy: boolean;
  /** Asks to revoke a link: the screen confirms first. */
  onRevoke: (linkId: string) => void;
};

const FOOTER = "Revoke a link to stop it; the people it already let in stay.";

/**
 * The Space's invite links that can still admit people, under its invite page, each revocable (a tap or, on iOS,
 * a swipe, after a confirmation). Nothing when there are none.
 */
export function ActiveLinksView(props: r<ActiveLinksViewProps>) {
  if (props.rows.length === 0) return null;
  return (
    <FormSection title="Active links" footer={FOOTER}>
      {props.rows.map((row: r<LinkRow>) => (
        <FormRow
          key={row.linkId}
          title="Invite link"
          subtitle={row.subtitle}
          value="Revoke"
          leading={<IconTile icon="link" tone="muted" />}
          accessibilityLabel={row.revokeLabel}
          disabled={props.busy}
          onPress={() => props.onRevoke(row.linkId)}
          swipe={[
            {
              label: "Revoke",
              destructive: true,
              onPress: () => props.onRevoke(row.linkId),
            },
          ]}
        />
      ))}
      {props.more !== null && (
        <FormRow
          tone="tint"
          title={props.more.loading ? reading("links") : showMore("links")}
          disabled={props.more.loading}
          onPress={props.more.onLoad}
        />
      )}
    </FormSection>
  );
}
