import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";

type Step = readonly [title: string, detail: string];

/** What to tap in WhatsApp; the Settings step differs by phone. */
function steps(ios: boolean): readonly Step[] {
  return [
    [
      "Open WhatsApp",
      "Find it on your home screen. This app stays open in the background.",
    ],
    [
      "Tap Settings",
      ios
        ? "It is at the bottom right."
        : "It is in the three-dot menu at the top right.",
    ],
    [
      "Tap Linked devices",
      "It lists the devices already linked to your account.",
    ],
    [
      "Tap Link a device",
      "WhatsApp may ask for Face ID or your passcode. A camera opens, but there is nothing to scan.",
    ],
    [
      "Tap Link with phone number instead",
      "It is the link under the camera view.",
    ],
    [
      "Type the code we show you",
      "Enter all 8 characters. Once WhatsApp accepts it, we take it from there.",
    ],
  ];
}

/** FTUE05b, "Before You Switch": the six steps to take in WhatsApp. */
export function WhatsAppBeforeStage(
  props: r<{ onBack: () => void; onGetCode: () => void }>,
) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <FirstRunPage
      title="Before You Switch"
      subtitle="You will leave this app for a minute. Here is exactly what to tap in WhatsApp."
      onBack={props.onBack}
      actions={{ primary: { label: "Get my code", onPress: props.onGetCode } }}
    >
      <ListGroup
        inset="icon"
        footer={`Keep this app open in the background. We'll show the code ${
          ios ? "in your Dynamic Island" : "in a small floating window"
        } while you're in WhatsApp.`}
      >
        {steps(ios).map(([title, detail]: Step, index: number) => (
          <ListRow
            key={title}
            leading={<IconTile round label={String(index + 1)} />}
            title={title}
            subtitle={detail}
            accessibilityLabel={`Step ${String(index + 1)}, ${title}. ${detail}`}
          />
        ))}
      </ListGroup>
    </FirstRunPage>
  );
}
