import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { IconTile } from "../../../ui/components/IconTile";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { FormCustom } from "../../groups/components/form/FormCustom";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { displayNote } from "../pairing-display-copy";
import { RELINK_CODE } from "../whatsapp-pairing-steps";
import { countdownText, type CodeView } from "../whatsapp-stages";
import { useCopyCode } from "./copy-code";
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

/** The short checklist under the code, one numbered row each. */
function Checklist() {
  return (
    <FormSection>
      {CHECKLIST.map((step: string, index: number) => (
        <FormRow
          key={step}
          leading={<IconTile round label={String(index + 1)} size={28} />}
          title={step}
          accessibilityLabel={`Step ${String(index + 1)}, ${step}`}
        />
      ))}
    </FormSection>
  );
}

/**
 * The code in a form row of its own, its countdown to the deadline the login
 * settled with Copy code at the end of it, and Get a new code. Keyed by the
 * code, so "Copied" starts over with a new one.
 */
function CodeSection(
  props: r<{ code: string; remainingMs: number; onNewCode: () => void }>,
) {
  const theme = useTheme();
  const copy = useCopyCode(props.code);
  return (
    <FormSection>
      <FormCustom>
        <View style={{ paddingVertical: theme.space.lg }}>
          <PairingCode code={props.code} />
        </View>
      </FormCustom>
      <FormRow
        leading={<Icon name="timer" size={16} color="mutedForeground" />}
        title={countdownText(props.remainingMs)}
        button={copy}
      />
      <FormRow tone="tint" title="Get a new code" onPress={props.onNewCode} />
    </FormSection>
  );
}

/** What the wait says: the system's activity row, and where the platform put the code. */
function WaitingSection(
  props: r<{
    presentation: Extract<CodeView, { kind: "waiting" }>["presentation"];
  }>,
) {
  // Where the platform put the code, as it answered (NU-14): nothing is promised that it did not draw.
  const where = displayNote(props.presentation);
  return (
    <FormSection {...(where === null ? {} : { footer: where })}>
      <FormRow
        busy
        title="Waiting for WhatsApp…"
        subtitle="We move on as soon as the link goes through."
      />
    </FormSection>
  );
}

/** A line of the wait with its tile: a failure's reason, an expired code, the code that could not be shown. */
function Notice(props: r<{ title: string; detail: string }>) {
  return (
    <FormSection>
      <FormRow
        leading={<IconTile round icon="info" />}
        title={props.title}
        subtitle={props.detail}
      />
    </FormSection>
  );
}

/** The wait for the code: the system's activity row, and a line that it is short. It ends in a failure with its own words, never spins on. */
function Requesting() {
  return (
    <FormSection>
      <FormRow
        busy
        title="Asking WhatsApp for your code…"
        subtitle="This takes a few seconds."
      />
    </FormSection>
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

/** The form of each state of the code page; the linked page has none. */
function Body(props: r<CodeStageProps>) {
  const { view } = props;
  switch (view.kind) {
    case "waiting":
      return (
        <>
          <CodeSection
            key={view.code}
            code={view.code}
            remainingMs={view.remainingMs}
            onNewCode={props.onNewCode}
          />
          <Checklist />
          {view.note !== null && (
            <Notice
              title={view.note}
              detail="Open it yourself, then type the code."
            />
          )}
          <WaitingSection presentation={view.presentation} />
        </>
      );
    case "requesting":
      return <Requesting />;
    case "expired":
      return (
        <Notice
          title="This code has expired"
          detail="Get a new code and enter it in WhatsApp."
        />
      );
    case "failed":
      return <Notice title={failureTitle(view.code)} detail={view.message} />;
    case "linked":
      return null;
  }
}

/**
 * FTUE05c, "Enter This Code": the code and what to do with it, then the wait
 * and the result, in a native form. Every wait ends in a reason and a fix
 * (C131): a code that was not asked for in time, a countdown that ran out, a
 * refused relink.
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
      form={<Body {...props} />}
    />
  );
}
