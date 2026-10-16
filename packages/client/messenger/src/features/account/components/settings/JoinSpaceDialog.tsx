import { ConfirmDialog } from "../../../../ui/components/ConfirmDialog";

export type JoinSpaceDialogProps = {
  open: boolean;
  code: string;
  onCode: (code: string) => void;
  /** The answer to the last try, or "". */
  status: string;
  busy: boolean;
  onJoin: () => void;
  onCancel: () => void;
};

/**
 * Joining a Space with the invitation code a member sent. Starting a new one
 * is the new Space flow's job, not a dialog's.
 */
export function JoinSpaceDialog(props: r<JoinSpaceDialogProps>) {
  return (
    <ConfirmDialog
      visible={props.open}
      title="Join a Space"
      message={
        props.status === ""
          ? "Enter the invitation code a member sent you."
          : props.status
      }
      field={{
        label: "Invitation code",
        value: props.code,
        onChangeText: props.onCode,
        autoCapitalize: "none",
      }}
      actions={[
        {
          label: "Join",
          disabled: props.busy || props.code.trim() === "",
          onPress: props.onJoin,
        },
      ]}
      onCancel={props.onCancel}
    />
  );
}
