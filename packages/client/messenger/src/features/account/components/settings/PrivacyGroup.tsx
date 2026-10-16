import type { AuthProvider } from "@common/contracts/http/auth";
import { ConfirmDialog } from "../../../../ui/components/ConfirmDialog";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { DELETION_MESSAGE, DELETION_TITLE } from "../../deletion";
import {
  confirmWithText,
  NO_CONFIRMATION_TEXT,
  PRIVACY_CAPTION,
} from "../../settings-text";

export type PrivacyViewProps = {
  /** The warning while the phone has no passcode, or null. */
  passcodeNotice: string | null;
  /** What the last deletion attempt answered, or "". */
  status: string;
  /** The account is gone: the row says so in place of the delete action. */
  deleted: boolean;
  deleting: boolean;
  /** The delete action is offered only to a signed-in account. */
  canDelete: boolean;
  asking: boolean;
  /** The providers the person can confirm with. */
  providers: readonly AuthProvider[];
  onAsk: () => void;
  onConfirm: (provider: AuthProvider) => void;
  onCancel: () => void;
};

function DeleteRow(props: r<PrivacyViewProps>) {
  if (props.deleted)
    return (
      <ListRow
        title="Account deleted"
        leading={<IconTile icon="check" tone="muted" />}
      />
    );
  if (!props.canDelete) return null;
  return (
    <ListRow
      destructive
      title="Delete account"
      disabled={props.deleting}
      leading={<IconTile icon="trash" tone="destructive" />}
      accessibilityHint="Asks you to confirm"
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
    <>
      <SectionHeader title="Privacy" />
      <ListGroup inset="icon" footer={PRIVACY_CAPTION}>
        {props.passcodeNotice !== null && (
          <ListRow
            title="No passcode on this phone"
            subtitle={props.passcodeNotice}
            leading={<IconTile icon="warning" tone="destructive" />}
          />
        )}
        {props.status !== "" && (
          <ListRow
            title={props.status}
            leading={<IconTile icon="info" tone="muted" />}
          />
        )}
        <DeleteRow {...props} />
      </ListGroup>
      <ConfirmDialog
        visible={props.asking}
        title={DELETION_TITLE}
        message={
          props.providers.length === 0 ? NO_CONFIRMATION_TEXT : DELETION_MESSAGE
        }
        actions={props.providers.map((provider: AuthProvider) => ({
          label: confirmWithText(provider),
          tone: "provider" as const,
          disabled: props.deleting,
          onPress: () => props.onConfirm(provider),
        }))}
        onCancel={props.onCancel}
      />
    </>
  );
}
