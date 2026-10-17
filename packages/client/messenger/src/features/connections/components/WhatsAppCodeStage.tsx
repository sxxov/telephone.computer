import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Icon } from "../../../ui/components/Icon";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { PillButton } from "../../../ui/components/PillButton";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { displayNote } from "../pairing-display-copy";
import { RELINK_CODE } from "../whatsapp-pairing-steps";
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
  /** The relinking refusal's fix: Settings, where WhatsApp is unlinked. */
  onOpenSettings: () => void;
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

/** The code on a filled card, its countdown to the deadline the login settled, and Copy code. */
function CodeCard(props: r<{ code: string; remainingMs: number }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        borderRadius: theme.radius.card,
        backgroundColor: theme.tokens.card,
        padding: theme.space.lg,
        paddingBottom: theme.space.xs,
      }}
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
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.xs,
          }}
        >
          <Icon name="timer" size={14} color="mutedForeground" />
          <Text role="caption" color="mutedForeground">
            {countdownText(props.remainingMs)}
          </Text>
        </View>
        <CopyCodeButton key={props.code} code={props.code} />
      </View>
    </View>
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
  const where = displayNote(props.presentation);
  return (
    <>
      <CodeCard code={props.code} remainingMs={props.remainingMs} />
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
      <View style={{ marginTop: theme.space.xxl, gap: theme.space.xs }}>
        <ActivityLabel label="Waiting for WhatsApp…" />
        <Text role="caption" color="mutedForeground" center>
          We move on as soon as the link goes through.
        </Text>
        {where !== null && (
          <Text role="caption" color="mutedForeground" center>
            {where}
          </Text>
        )}
      </View>
    </>
  );
}

/** The wait for the code: the system spinner, and a line that it is short. It ends in a failure with its own words, never spins on. */
function Requesting() {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space.xs }}>
      <ActivityLabel label="Asking WhatsApp for your code…" />
      <Text role="caption" color="mutedForeground" center>
        This takes a few seconds.
      </Text>
    </View>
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

/** What a failure is called: the refused relink is a different problem from a link that went wrong. */
function failureTitle(code: string | null): string {
  return code === RELINK_CODE
    ? "WhatsApp is already linked on this phone"
    : "WhatsApp could not link";
}

/** The buttons of each state: the code's wait opens WhatsApp; every ending offers its way out. */
function actionsOf(props: r<CodeStageProps>) {
  const { view } = props;
  if (view.kind === "waiting")
    return {
      primary: { label: "Open WhatsApp", onPress: props.onOpenWhatsApp },
    };
  if (view.kind === "requesting")
    return {
      primary: {
        label: "Getting your code…",
        onPress: props.onNewCode,
        disabled: true,
      },
    };
  // Only Settings can lift this refusal, so it leads, and a new try stays one tap away for after.
  if (view.kind === "failed" && view.code === RELINK_CODE)
    return {
      primary: { label: "Open Settings", onPress: props.onOpenSettings },
      secondary: { label: "Try again", onPress: props.onNewCode },
    };
  return { primary: { label: "Get a new code", onPress: props.onNewCode } };
}

/**
 * FTUE05c, "Enter This Code": the code and what to do with it, then the wait
 * and the result. Every wait ends in a reason and a fix (C131): a code that
 * was not asked for in time, a countdown that ran out, a refused relink.
 */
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
  return (
    <FirstRunPage
      title="Enter This Code"
      subtitle="Open WhatsApp and type it in under Linked devices. It expires soon."
      onBack={props.onBack}
      actions={actionsOf(props)}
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
      {view.kind === "requesting" && <Requesting />}
      {view.kind === "expired" && (
        <Notice
          title="This code has expired"
          detail="Get a new code and enter it in WhatsApp."
        />
      )}
      {view.kind === "failed" && (
        <Notice title={failureTitle(view.code)} detail={view.message} />
      )}
    </FirstRunPage>
  );
}
