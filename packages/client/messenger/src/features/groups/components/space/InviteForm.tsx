import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

type InviteFormProps = {
  /** Asks for an address (a native alert with a field): the section sends it. */
  onAsk: () => void;
  busy: boolean;
  /** The invitation just issued, whose code the owner can share, and whether it was revoked. */
  issued: { revoked: boolean; revoking: boolean } | null;
  onShare: () => void;
  /** Asks to revoke the invitation: the screen confirms first. */
  onRevoke: () => void;
  /** The answer to the last try, or "". */
  status: string;
  /** Upgrade, offered to the owner when the answer was that the plan has no seat left; null otherwise. */
  onUpgrade: (() => void) | null;
};

/** Invites by email: the person joins with the code shown, under Join a Space in Settings. */
export function InviteForm(props: r<InviteFormProps>) {
  return (
    <FormSection title="Invite someone">
      <FormRow
        tone="tint"
        title="Invite by email"
        leading={<IconTile icon="mail" tone="tint" />}
        disabled={props.busy}
        busy={props.busy}
        onPress={props.onAsk}
      />
      {props.issued !== null && (
        <FormRow
          title="Send this code to the person you invited"
          subtitle="They enter it under Join a Space in Settings."
          value="Share code"
          leading={<IconTile icon="link" tone="tint" />}
          onPress={props.onShare}
        />
      )}
      {props.issued !== null && (
        <FormRow
          tone="destructive"
          title={
            props.issued.revoked
              ? "Invitation revoked"
              : "Revoke this invitation"
          }
          disabled={props.issued.revoking || props.issued.revoked}
          onPress={props.onRevoke}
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
