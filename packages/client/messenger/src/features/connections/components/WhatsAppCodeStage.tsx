import { View } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { PillButton } from "../../../ui/components/PillButton";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { displayNote } from "../pairing-display-copy";
import { countdownText, type CodeView } from "../whatsapp-stages";
import { CopyCodeButton } from "./CopyCodeButton";
import { LinkedArt } from "./LinkedArt";
import { PairingCode } from "./PairingCode";

/** The short checklist under the code. */
const CHECKLIST = [
  "Open WhatsApp and tap Settings",
  "Tap Linked devices, then Link a device",
  "Tap Link with phone number instead",
  "Type the code above",
] as const;

type CodeStageProps = {
  view: CodeView;
  onBack: () => void;
  onOpenWhatsApp: () => void;
  /** Asks for another code. */
  onNewCode: () => void;
  /** After the link: back to the apps. */
  onContinue: () => void;
};

function Checklist() {
  return (
    <ListGroup inset="icon">
      {CHECKLIST.map((step: string, index: number) => (
        <ListRow
          key={step}
          leading={<IconTile round label={String(index + 1)} size={28} />}
          title={step}
          accessibilityLabel={`Step ${String(index + 1)}, ${step}`}
        />
      ))}
    </ListGroup>
  );
}

function Waiting(
  props: r<{
    code: string;
    remainingMs: number;
    note: string | null;
    presentation: Extract<CodeView, { kind: "waiting" }>["presentation"];
    onNewCode: () => void;
  }>,
) {
  const theme = useTheme();
  // Where the platform put the code, as it answered (NU-14): nothing is promised that it did not draw.
  const where = displayNote(props.presentation, theme.platform);
  return (
    <>
      <GlassSurface radius={22}>
        <View
          style={{ padding: theme.space.lg, paddingBottom: theme.space.xs }}
        >
          <PairingCode code={props.code} />
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: theme.space.xs,
            }}
          >
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
            >
              <Icon name="timer" size={14} color="labelSecondary" />
              <Text role="caption" color="labelSecondary">
                {countdownText(props.remainingMs)}
              </Text>
            </View>
            <CopyCodeButton key={props.code} code={props.code} />
          </View>
        </View>
      </GlassSurface>
      <View style={{ alignItems: "center" }}>
        <PillButton
          variant="text"
          label="Get a new code"
          onPress={props.onNewCode}
        />
      </View>
      <View style={{ marginTop: theme.space.sm }}>
        <Checklist />
      </View>
      {props.note !== null && (
        <View style={{ marginTop: theme.space.lg }}>
          <Notice
            title={props.note}
            detail="Open it yourself, then type the code."
          />
        </View>
      )}
      <View style={{ marginTop: theme.space.lg }}>
        <ListGroup inset="icon" {...(where === null ? {} : { footer: where })}>
          <ListRow
            leading={<IconTile round icon="clock" />}
            title="Waiting for WhatsApp…"
            subtitle="We move on as soon as the link goes through."
          />
        </ListGroup>
      </View>
    </>
  );
}

function Notice(props: r<{ title: string; detail: string }>) {
  return (
    <ListGroup inset="icon">
      <ListRow
        leading={<IconTile round icon="info" />}
        title={props.title}
        subtitle={props.detail}
      />
    </ListGroup>
  );
}

/** FTUE05c, "Enter This Code": the code and what to do with it, then the wait and the result. */
export function WhatsAppCodeStage(props: r<CodeStageProps>) {
  const { view } = props;
  if (view.kind === "linked")
    return (
      <FirstRunPage
        title="WhatsApp Linked"
        subtitle="Your WhatsApp chats will start showing up in a moment."
        illustration={<LinkedArt network="whatsapp" />}
        actions={{ primary: { label: "Continue", onPress: props.onContinue } }}
      />
    );
  const action =
    view.kind === "waiting"
      ? { label: "Open WhatsApp", onPress: props.onOpenWhatsApp }
      : {
          label:
            view.kind === "requesting"
              ? "Getting your code…"
              : "Get a new code",
          onPress: props.onNewCode,
          disabled: view.kind === "requesting",
        };
  return (
    <FirstRunPage
      title="Enter This Code"
      subtitle="Open WhatsApp and type it in under Linked devices. It expires soon."
      onBack={props.onBack}
      actions={{ primary: action }}
    >
      {view.kind === "waiting" && (
        <Waiting
          code={view.code}
          remainingMs={view.remainingMs}
          note={view.note}
          presentation={view.presentation}
          onNewCode={props.onNewCode}
        />
      )}
      {view.kind === "requesting" && (
        <Notice
          title="Asking WhatsApp for your code…"
          detail="This takes a few seconds."
        />
      )}
      {view.kind === "expired" && (
        <Notice
          title="This code has expired"
          detail="Get a new code and enter it in WhatsApp."
        />
      )}
      {view.kind === "failed" && (
        <Notice title="WhatsApp could not link" detail={view.message} />
      )}
    </FirstRunPage>
  );
}
