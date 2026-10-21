import { Callout, FlowPage } from "../../../ui";
import { NotificationArt } from "./Illustrations";

type NotificationsPageProps = {
  /** The system's prompt is up, or its answer is being read. */
  asking: boolean;
  /** The system will not ask again: only its settings can turn notifications on. */
  blocked: boolean;
  onTurnOn: () => void;
  onOpenSettings: () => void;
  onSkip: () => void;
};

/**
 * The page of FTUE09, "Get a Nudge": says what the notifications are for and
 * what they show. "Turn on notifications" is the page's one primary, drawn
 * prominent like every page's (§0 R-4, R3-08), and shows the system's own
 * prompt; "Not now" is the quiet answer under it. When the system will not
 * ask any more, a callout says so and the primary opens the system's
 * settings instead; "Continue" goes on without them.
 */
export function NotificationsPage(props: r<NotificationsPageProps>) {
  return (
    <FlowPage
      title="Get a Nudge"
      subtitle="We tell you when a message needs a reply, so nothing gets missed. Nothing else."
      illustration={<NotificationArt />}
      note="Sender names and message previews show on this phone only. You can turn them off in Settings."
      action={{
        primary: props.blocked
          ? { label: "Open Settings", onPress: props.onOpenSettings }
          : {
              label: "Turn on notifications",
              busy: props.asking,
              disabled: props.asking,
              onPress: props.onTurnOn,
            },
        secondary: {
          label: props.blocked ? "Continue" : "Not now",
          emphasis: "tertiary",
          onPress: props.onSkip,
        },
      }}
    >
      {props.blocked ? (
        <Callout
          tone="info"
          icon="bell"
          title="Notifications are off for telephone.computer"
          body="Turn them on in Settings, or carry on without them. You can change this any time."
        />
      ) : null}
    </FlowPage>
  );
}
