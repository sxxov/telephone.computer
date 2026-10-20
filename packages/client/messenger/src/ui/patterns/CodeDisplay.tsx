import { Button } from "../controls/Button";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

export type CodeDisplayProps = {
  /** The code, as the person types it elsewhere. */
  value: string;
  /** What the copy button says: "Copy code". */
  copyLabel: string;
  /** Copies the code; the kit then says it was copied. */
  onCopy: () => void;
  /** When the code stops working, in milliseconds since the epoch; the kit counts down to it. */
  expiresAt?: number;
};

/**
 * A code to read out or type elsewhere, with copy and its countdown, padded
 * by its container (R3-05). Stub: the code and its copy button; UL-17 adds
 * the copied feedback and the countdown.
 */
export function CodeDisplay(props: r<CodeDisplayProps>) {
  return (
    <Stack gap="item" align="center">
      <Text textStyle="display" mono selectable align="center">
        {props.value}
      </Text>
      <Button
        label={props.copyLabel}
        icon="copy"
        emphasis="tertiary"
        onPress={props.onCopy}
      />
    </Stack>
  );
}
