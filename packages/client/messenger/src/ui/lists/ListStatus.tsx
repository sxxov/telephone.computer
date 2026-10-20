import { TRY_AGAIN } from "../../lib";
import { Button } from "../controls/Button";
import { Spinner } from "../feedback/Spinner";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

/** What a list is doing at its end: reading, failed (with "Try again"), or empty. */
export type ListStatusProps =
  | { state: "loading" | "empty"; label: string }
  | { state: "failed"; label: string; onRetry: () => void };

/** One line of a list's state, in its rows' place. Stub: words and a retry; UL-12 owns the look. */
export function ListStatus(props: r<ListStatusProps>) {
  if (props.state === "loading") return <Spinner label={props.label} />;
  return (
    <Stack gap="item" align="center" padding="item">
      <Text textStyle="supporting" tone="secondary" align="center">
        {props.label}
      </Text>
      {props.state === "failed" ? (
        <Button
          label={TRY_AGAIN}
          onPress={props.onRetry}
          emphasis="tertiary"
          size="small"
        />
      ) : null}
    </Stack>
  );
}
