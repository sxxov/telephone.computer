import { View } from "react-native";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { JoinViewState } from "../../pending-invite";
import { StepFrame } from "../flow/StepFrame";

export type JoinLinkViewProps = {
  state: JoinViewState;
  onRetry: () => void;
  onChats: () => void;
  /** Close, in the bar: leaves the page for Chats, as the link has nothing to go back to. */
  onClose: () => void;
};

const SAYS: Record<JoinViewState, string> = {
  joining: "Joining the Space…",
  not_a_link: "This is not a Space invite link.",
  invalid:
    "This invite link no longer works. Ask the person who sent it for a new one.",
  full: "This Space is full. Ask its owner to make room or upgrade the plan, then try again.",
  busy: "The Space service is busy. Try again shortly.",
  error: "Could not join the Space. Check your connection and try again.",
};

/**
 * What opening a Space invite link shows while it joins, and why it did not
 * when it could not: the system's activity indicator while it joins, then the
 * way on, which is Chats, or another try when trying again can help. The bar
 * (title "Join a Space") has Close, since a link opened cold has nothing to go
 * back to.
 */
export function JoinLinkView(props: r<JoinLinkViewProps>) {
  const theme = useTheme();
  const retry =
    props.state === "busy" || props.state === "error" || props.state === "full";
  const action = retry
    ? { label: "Try again", onPress: props.onRetry }
    : { label: "Go to Chats", onPress: props.onChats };
  return (
    <StepFrame
      close={{ label: "Close", onPress: props.onClose }}
      {...(props.state === "joining" ? {} : { primary: action })}
      {...(retry
        ? {
            secondary: {
              label: "Go to Chats",
              onPress: props.onChats,
              variant: "text" as const,
            },
          }
        : {})}
    >
      <View
        style={{
          paddingTop: theme.space.xl,
          paddingHorizontal: theme.space.xl,
          gap: theme.space.md,
        }}
      >
        {props.state === "joining" ? (
          <ActivityLabel label={SAYS.joining} />
        ) : (
          <Text role="body" color="mutedForeground">
            {SAYS[props.state]}
          </Text>
        )}
      </View>
    </StepFrame>
  );
}
