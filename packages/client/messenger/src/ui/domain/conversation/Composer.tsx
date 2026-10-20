import { IconButton } from "../../controls/IconButton";
import { MessageInput } from "../../fields/MessageInput";
import { Stack } from "../../primitives/Stack";

export type ComposerProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSend: () => void;
  /** What the send button says to a screen reader: "Send". */
  sendLabel: string;
  /** Opens the attach menu. */
  onAttach?: () => void;
  disabled?: boolean;
};

/** The bottom of a conversation: attach, the input, send. Its shape is UL-21's to settle. */
export function Composer(props: r<ComposerProps>) {
  return (
    <Stack direction="horizontal" gap="item" align="end" padding="item">
      {props.onAttach === undefined ? null : (
        <IconButton
          icon="add"
          accessibilityLabel="Attach"
          onPress={props.onAttach}
        />
      )}
      <MessageInput
        value={props.value}
        onChange={props.onChange}
        placeholder={props.placeholder}
        layout={{ flex: "fill" }}
        {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      />
      <IconButton
        icon="send"
        emphasis="primary"
        accessibilityLabel={props.sendLabel}
        onPress={props.onSend}
        disabled={props.disabled === true || props.value.length === 0}
      />
    </Stack>
  );
}
