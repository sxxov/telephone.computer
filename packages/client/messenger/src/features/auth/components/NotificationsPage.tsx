import { GlassEffectContainer, VStack } from "@expo/ui/swift-ui";
import { BottomDock } from "../../../ui/components/BottomDock";
import { IconTile } from "../../../ui/components/IconTile";
import { NativeHost } from "../../../ui/components/NativeHost";
import {
  SecondaryButton,
  SecondarySwiftButton,
} from "../../../ui/components/SecondaryButton";
import { useTheme } from "../../../ui/theme/useTheme";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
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

type PageAction = { label: string; onPress: () => void; disabled?: boolean };

/** The gap between the two buttons, as between any stacked pair of the first run's buttons. */
const GAP = 8;

/**
 * The page's two answers, drawn alike (DR-17, `157769ee`): turning
 * notifications on has the same colour and configuration as "Not now", so
 * the page asks without pushing either. iOS: two system glass buttons in one
 * glass container, 8 pt apart; Android: two Material text buttons, the way
 * "Not now" is drawn on the other first-run pages. "Not now" stays on top.
 */
function Answers(props: r<{ main: PageAction; other: PageAction }>) {
  const theme = useTheme();
  if (theme.platform === "ios")
    return (
      <BottomDock>
        <NativeHost matchContents={{ vertical: true }}>
          <GlassEffectContainer spacing={GAP / 2}>
            <VStack spacing={GAP}>
              <SecondarySwiftButton {...props.other} variant="glass" />
              <SecondarySwiftButton {...props.main} variant="glass" />
            </VStack>
          </GlassEffectContainer>
        </NativeHost>
      </BottomDock>
    );
  return (
    <BottomDock>
      <SecondaryButton {...props.other} variant="text" />
      <SecondaryButton {...props.main} variant="text" />
    </BottomDock>
  );
}

/**
 * The page of FTUE09, "Get a Nudge": says what the notifications are for and
 * what they show. "Turn on notifications" shows the system's own prompt. When
 * the system will not show it any more, the button opens the system's
 * settings instead, and says why; "Not now" and "Continue" both go on. Both
 * answers look alike (`Answers`). It is
 * a native form: the words and the bell, its one row (when the system will
 * not ask) and the note, in the text size and spacing of the other pages.
 */
export function NotificationsPage(props: r<NotificationsPageProps>) {
  return (
    <FirstRunPage
      title="Get a Nudge"
      subtitle="We tell you when a message needs a reply, so nothing gets missed. Nothing else."
      illustration={<NotificationArt />}
      note="Sender names and message previews show on this phone only. You can turn them off in Settings."
      dock={
        <Answers
          main={
            props.blocked
              ? { label: "Open Settings", onPress: props.onOpenSettings }
              : {
                  label: "Turn on notifications",
                  disabled: props.asking,
                  onPress: props.onTurnOn,
                }
          }
          other={{
            label: props.blocked ? "Continue" : "Not now",
            onPress: props.onSkip,
          }}
        />
      }
      form={
        props.blocked && (
          <FormSection>
            <FormRow
              leading={<IconTile round icon="bell" />}
              title="Notifications are off for telephone.computer"
              subtitle="Turn them on in Settings, or carry on without them. You can change this any time."
            />
          </FormSection>
        )
      }
    />
  );
}
