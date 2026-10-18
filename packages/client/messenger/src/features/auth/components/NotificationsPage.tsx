import { View } from "react-native";
import { IconTile } from "../../../ui/components/IconTile";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormPlain } from "../../../ui/form/FormPlain";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { useTheme } from "../../../ui/theme/useTheme";
import {
  FirstRunFormIntro,
  FirstRunNote,
  firstRunSpace,
} from "./FirstRunIntro";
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
 * a native form: the words and the bell, its one row (when the system will
 * not ask) and the note, in the text size and spacing of the other pages.
 */
export function NotificationsPage(props: r<NotificationsPageProps>) {
  const space = firstRunSpace(useTheme());
  return (
    <FirstRunPage
      title="Get a Nudge"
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
          <FirstRunFormIntro
            subtitle="We tell you when a message needs a reply, so nothing gets missed. Nothing else."
            illustration={<NotificationArt />}
          />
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
            <View style={{ paddingTop: space.block }}>
              <FirstRunNote>
                Sender names and message previews show on this phone only. You
                can turn them off in Settings.
              </FirstRunNote>
            </View>
          </FormPlain>
        </>
      }
    />
  );
}
