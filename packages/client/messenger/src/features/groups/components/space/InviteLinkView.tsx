import { IconTile } from "../../../../ui/components/IconTile";
import type { LinkRow } from "../../invite-links";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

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
  /** Asks to revoke a link: the screen confirms first. */
  onRevoke: (linkId: string) => void;
  /** The answer to the last try, or "". */
  status: string;
  /** Upgrade, offered to the owner when the answer was that the plan has no seat left; null otherwise. */
  onUpgrade: (() => void) | null;
};

const FOOTER =
  "Anyone with the link can join as a member until it expires or is full. Revoke a link to stop it; the people it already let in stay.";

/**
 * The Space's invite links for the owner or an admin: make one and share it,
 * or revoke one. A link's token is shown once, so only the link made on this
 * phone since the screen opened can be shared again; the rest can be revoked
 * (a tap or, on iOS, a swipe, after a confirmation).
 */
export function InviteLinkView(props: r<InviteLinkViewProps>) {
  return (
    <FormSection title="Invite link" footer={FOOTER}>
      {props.shareable && (
        <FormRow
          tone="tint"
          title="Share invite link"
          subtitle="Send it in any app"
          leading={<IconTile icon="link" tone="tint" />}
          onPress={props.onShare}
        />
      )}
      <FormRow
        tone="tint"
        title="Create invite link"
        leading={<IconTile icon="add" tone="tint" />}
        disabled={props.busy}
        onPress={props.onCreate}
      />
      {props.state === "loading" && (
        <FormRow title="Reading invite links…" busy />
      )}
      {props.state === "failed" && (
        <FormRow title="Could not read the invite links." tone="destructive" />
      )}
      {props.state === "failed" && (
        <FormRow tone="tint" title="Try again" onPress={props.onRetry} />
      )}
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
          title={props.more.loading ? "Reading links…" : "Show more links"}
          disabled={props.more.loading}
          onPress={props.more.onLoad}
        />
      )}
      {props.status !== "" && (
        <FormRow title={props.status} tone="destructive" />
      )}
      {props.onUpgrade !== null && (
        <FormRow
          tone="tint"
          title="Upgrade"
          chevron
          onPress={props.onUpgrade}
        />
      )}
    </FormSection>
  );
}
