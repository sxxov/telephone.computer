import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../groups/components/form/FormRow";
import { FormSection } from "../../../groups/components/form/FormSection";
import { PRIVACY_CAPTION } from "../../settings-text";

export type PrivacyViewProps = {
  /** The warning while the phone has no passcode, or null. */
  passcodeNotice: string | null;
  /** What the last deletion attempt answered, or "". */
  status: string;
  /** The account is gone: the row says so in place of the delete action. */
  deleted: boolean;
  /** The deletion is running, or its confirmation is being read: the action waits. */
  deleting: boolean;
  /** The delete action is offered only to a signed-in account. */
  canDelete: boolean;
  /** Asks the confirmation: the screen asks it in the native dialog, with the message it reads then. */
  onAsk: () => void;
};

/** The delete row, or the one that says the account is gone; none when there is nothing to delete. */
function deleteRow(props: r<PrivacyViewProps>) {
  if (props.deleted)
    return (
      <FormRow
        title="Account deleted"
        leading={<IconTile icon="check" tone="muted" />}
      />
    );
  if (!props.canDelete) return null;
  return (
    <FormRow
      tone="destructive"
      title="Delete account"
      busy={props.deleting}
      disabled={props.deleting}
      leading={<IconTile icon="trash" tone="destructive" />}
      accessibilityLabel="Delete account. Asks you to confirm"
      onPress={props.onAsk}
    />
  );
}

/** Privacy: the passcode warning, and deleting the account, confirmed with the provider. */
export function PrivacyGroup(props: r<PrivacyViewProps>) {
  const empty =
    !props.canDelete &&
    !props.deleted &&
    props.passcodeNotice === null &&
    props.status === "";
  if (empty) return null;
  return (
    <FormSection title="Privacy" footer={PRIVACY_CAPTION}>
      {props.passcodeNotice !== null && (
        <FormRow
          title="No passcode on this phone"
          subtitle={props.passcodeNotice}
          leading={<IconTile icon="warning" tone="destructive" />}
        />
      )}
      {props.status !== "" && (
        <FormRow
          title={props.status}
          leading={<IconTile icon="info" tone="muted" />}
        />
      )}
      {deleteRow(props)}
    </FormSection>
  );
}
