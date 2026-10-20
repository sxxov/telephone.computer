import { Stack } from "../../primitives/Stack";
import { Surface } from "../../primitives/Surface";
import { Text } from "../../primitives/Text";

export type BubbleProps = {
  /** `in` from someone else, `out` from the person. */
  direction: "in" | "out";
  text: string;
  /** When it was sent, as words. */
  time: string;
  /** Who sent it, in a group chat. */
  sender?: string;
  /** It touches the bubble above or below it from the same sender: those corners join. */
  joined?: { above: boolean; below: boolean };
};

/** A message's bubble. Its shape is UL-21's to settle when the conversation moves into the kit. */
export function Bubble(props: r<BubbleProps>) {
  return (
    <Surface
      level={props.direction === "out" ? "inset" : "raised"}
      padding="item"
      layout={{ align: props.direction === "out" ? "end" : "start" }}
    >
      <Stack gap="none">
        {props.sender === undefined ? null : (
          <Text textStyle="caption" strong>
            {props.sender}
          </Text>
        )}
        <Text textStyle="body" selectable>
          {props.text}
        </Text>
        <Text textStyle="micro" tone="secondary" align="end">
          {props.time}
        </Text>
      </Stack>
    </Surface>
  );
}
