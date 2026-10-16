import { ConfirmDialog } from "../../../../ui/components/ConfirmDialog";

/** Which of the two dialogs is open. */
export type SpaceDialog = "new" | "join" | null;

export type SpaceDialogsProps = {
  open: SpaceDialog;
  name: string;
  onName: (name: string) => void;
  code: string;
  onCode: (code: string) => void;
  /**
   * The name of a creation this phone has not seen confirmed. While one
   * waits, trying again repeats that request, so the name cannot change.
   */
  pendingName: string | null;
  /** The answer to the last try, or "". */
  status: string;
  busy: boolean;
  onCreate: () => void;
  onJoin: () => void;
  onCancel: () => void;
};

function newMessage(props: r<SpaceDialogsProps>): string {
  const intro =
    props.pendingName === null
      ? "Choose a name for your Space."
      : `Creating “${props.pendingName}” was not confirmed. Trying again sends the same request, so only one Space is made.`;
  return props.status === "" ? intro : `${intro} ${props.status}`;
}

/**
 * The two ways to get a Space that Settings still has: starting a new one by
 * name, and joining one with the invitation code a member sent.
 */
export function SpaceDialogs(props: r<SpaceDialogsProps>) {
  const waiting = props.pendingName !== null;
  return (
    <>
      <ConfirmDialog
        visible={props.open === "new"}
        title="New Space"
        message={newMessage(props)}
        {...(waiting
          ? {}
          : {
              field: {
                label: "Space name",
                value: props.name,
                onChangeText: props.onName,
                autoCapitalize: "words" as const,
              },
            })}
        actions={[
          {
            label: waiting ? "Try again" : "Create",
            disabled: props.busy || (!waiting && props.name.trim() === ""),
            onPress: props.onCreate,
          },
        ]}
        onCancel={props.onCancel}
      />
      <ConfirmDialog
        visible={props.open === "join"}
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
    </>
  );
}
