import { IconTile } from "../../../ui/components/IconTile";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormPlain } from "../../groups/components/form/FormPlain";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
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
 * what they show. "Turn on notifications" shows the system's own prompt. When
 * the system will not show it any more, the button opens the system's
 * settings instead, and says why; "Not now" and "Continue" both go on. It is
 * a native form: its one row (when the system will not ask) and the note.
 */
export function NotificationsPage(props: r<NotificationsPageProps>) {
  return (
    <FirstRunPage
      title="Get a Nudge"
      subtitle="We tell you when a message needs a reply, so nothing gets missed. Nothing else."
      illustration={<NotificationArt />}
      actions={{
        primary: props.blocked
          ? { label: "Open Settings", onPress: props.onOpenSettings }
          : {
              label: "Turn on notifications",
              disabled: props.asking,
              onPress: props.onTurnOn,
            },
        secondary: {
          label: props.blocked ? "Continue" : "Not now",
          onPress: props.onSkip,
        },
      }}
      form={
        <>
          {props.blocked && (
            <FormSection>
              <FormRow
                leading={<IconTile round icon="bell" />}
                title="Notifications are off for telephone.computer"
                subtitle="Turn them on in Settings, or carry on without them. You can change this any time."
              />
            </FormSection>
          )}
          <FormPlain>
            <Text role="caption" color="mutedForeground">
              Sender names and message previews show on this phone only. You can
              turn them off in Settings.
            </Text>
          </FormPlain>
        </>
      }
    />
  );
}
