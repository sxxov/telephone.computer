import { View } from "react-native";
import { HIDDEN } from "../../../../ui/components/a11y";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { IconTile } from "../../../../ui/components/IconTile";
import { Loading } from "../../../../ui/components/Loading";
import { Text } from "../../../../ui/components/Text";
import type { IconName } from "../../../../ui/icons";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { JoinViewState } from "../../pending-invite";
import { StepFrame } from "../flow/StepFrame";
import { SPACE_SERVICE_BUSY, TRY_AGAIN } from "../../../../lib/copy";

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
  busy: SPACE_SERVICE_BUSY,
  error: "Could not join the Space. Check your connection and try again.",
};

/** Android: the glyph each answer shows in its hero shape. */
const GLYPH: Record<Exclude<JoinViewState, "joining">, IconName> = {
  not_a_link: "link",
  invalid: "link",
  full: "people",
  busy: "clock",
  error: "offline",
};

/** The hero glyph and its shape's size, as an empty state draws them. */
const HERO = 96;

/**
 * Android, in M3 Expressive: centred under the bar, M3's loading indicator
 * while it joins, then the answer's glyph in the hero shape (ui.md 1.10's
 * empty states), each over its words in bodyLarge.
 */
function AndroidBody(props: r<{ state: JoinViewState }>) {
  const theme = useTheme();
  const words = SAYS[props.state];
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        alignItems: "center",
        paddingTop: theme.space.xxxl,
        paddingHorizontal: theme.space.xxl,
        gap: theme.space.xxl,
      }}
    >
      {props.state === "joining" ? (
        <Loading label={words} />
      ) : (
        <IconTile
          round
          icon={GLYPH[props.state]}
          size={HERO}
          shape={{ role: "hero" }}
        />
      )}
      {/* While it joins, the indicator says the words to a screen reader already. */}
      <View {...(props.state === "joining" ? HIDDEN : {})}>
        <Text role="body" color="mutedForeground" center>
          {words}
        </Text>
      </View>
    </View>
  );
}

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
    ? { label: TRY_AGAIN, onPress: props.onRetry }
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
      {theme.platform === "android" ? (
        <AndroidBody state={props.state} />
      ) : (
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
      )}
    </StepFrame>
  );
}
