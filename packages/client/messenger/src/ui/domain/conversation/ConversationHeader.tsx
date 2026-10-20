import type { SourceNetwork } from "@common/contracts/source";
import { Avatar } from "../../identity/Avatar";
import { Stack } from "../../primitives/Stack";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";

export type ConversationHeaderProps = {
  title: string;
  subtitle?: string;
  avatar: {
    name: string;
    seed?: string;
    photo?: string;
    badge?: SourceNetwork;
  };
  /** Opens the chat's settings. */
  onPress?: () => void;
};

/** The chat's avatar and title in the bar. Its shape is UL-21's to settle; stub: in content. */
export function ConversationHeader(props: r<ConversationHeaderProps>) {
  const body = (
    <Stack direction="horizontal" gap="item" align="center">
      <Avatar size="inline" {...props.avatar} />
      <Stack>
        <Text textStyle="rowTitle" strong lines={1}>
          {props.title}
        </Text>
        {props.subtitle === undefined ? null : (
          <Text textStyle="caption" tone="secondary" lines={1}>
            {props.subtitle}
          </Text>
        )}
      </Stack>
    </Stack>
  );
  return props.onPress === undefined ? (
    body
  ) : (
    <Touchable onPress={props.onPress} accessibilityLabel={props.title}>
      {body}
    </Touchable>
  );
}
