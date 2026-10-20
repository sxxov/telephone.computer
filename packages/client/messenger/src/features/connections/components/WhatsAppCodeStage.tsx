import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { IconTile } from "../../../ui/components/IconTile";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { FormCustom } from "../../../ui/form/FormCustom";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { displayNote } from "../pairing-display-copy";
import { guideStatus, type GuideState } from "../whatsapp-guide";
import { RELINK_CODE } from "../whatsapp-pairing-steps";
import {
  countdownText,
  pointsToWindow,
  type CodeView,
} from "../whatsapp-stages";
import { CopyCodeButton } from "./CopyCodeButton";
import { PairingCode } from "./PairingCode";
import { LinkedArt } from "./LinkedArt";
import { TRY_AGAIN } from "../../../lib/copy";

/** What the main button says: the window, or the Live Activity, goes with the person into WhatsApp. */
const CONTINUE = "Continue in WhatsApp";

/** The short checklist under the code, when no window carries the steps. */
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
 * The code in a form row of its own with its copy icon at the end, the
 * countdown to the deadline the login settled, and Get a new code. Keyed by
 * the code, so "Copied" starts over with a new one.
 */
function CodeSection(
  props: r<{ code: string; remainingMs: number; onNewCode: () => void }>,
) {
  const theme = useTheme();
  return (
    <FormSection>
      <FormCustom>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingVertical: theme.space.lg,
          }}
        >
          {/* As wide as the copy icon, so the code stays in the middle. */}
          <View style={{ width: theme.size.hit }} />
          <View style={{ flex: 1 }}>
            <PairingCode code={props.code} />
          </View>
          <CopyCodeButton code={props.code} />
        </View>
      </FormCustom>
      <FormRow
        leading={<Icon name="timer" size={16} color="mutedForeground" />}
        title={countdownText(props.remainingMs)}
      />
      <FormRow tone="tint" title="Get a new code" onPress={props.onNewCode} />
    </FormSection>
  );
}

/** Where the person is sent while the guide window is up: the window, not this page (DR-04). */
function PointerSection() {
  return (
    <FormSection>
      <FormRow
        leading={<IconTile round icon="pictureInPicture" />}
        title="Follow the floating window"
        subtitle="It shows what to tap in WhatsApp, step by step. Tap it for Back and Next."
      />
    </FormSection>
  );
}

/**
 * What the wait says: the system's activity row, and either where the guide
 * window is (the step it shows) or where the platform put the code.
 */
function WaitingSection(
  props: r<{
    presentation: Extract<CodeView, { kind: "waiting" }>["presentation"];
    guide: GuideState | null;
  }>,
) {
  // Where the platform put the code, as it answered (NU-14): nothing is promised that it did not draw.
  const where = props.guide === null ? displayNote(props.presentation) : null;
  return (
    <FormSection {...(where === null ? {} : { footer: where })}>
      <FormRow
        busy
        title="Waiting for WhatsApp…"
        subtitle={
          props.guide === null
            ? "We move on as soon as the link goes through."
            : `${guideStatus(props.guide)}. We move on as soon as the link goes through.`
        }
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

/** The buttons of each state: the wait continues in WhatsApp; every ending offers its way out. */
function actionsOf(props: r<CodeStageProps>) {
  const { view } = props;
  const primary = { label: CONTINUE, onPress: props.onOpenWhatsApp };
  if (view.kind === "waiting") return { primary };
  if (view.kind === "requesting")
    // The window's first steps need no code, so with it up the person may go on.
    return pointsToWindow(view)
      ? { primary }
      : {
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
      secondary: { label: TRY_AGAIN, onPress: props.onNewCode },
    };
  return { primary: { label: "Get a new code", onPress: props.onNewCode } };
}

/** The form of each state of the code page; the linked page has none. */
function Body(props: r<CodeStageProps>) {
  const { view } = props;
  const pointer = pointsToWindow(view);
  switch (view.kind) {
    case "waiting":
      return (
        <>
          {pointer && <PointerSection />}
          <CodeSection
            key={view.code}
            code={view.code}
            remainingMs={view.remainingMs}
            onNewCode={props.onNewCode}
          />
          {!pointer && <Checklist />}
          {view.note !== null && (
            <Notice
              title={view.note}
              detail="Open it yourself, then type the code."
            />
          )}
          <WaitingSection
            presentation={view.presentation}
            guide={pointer ? view.guide : null}
          />
        </>
      );
    case "requesting":
      return (
        <>
          {pointer && <PointerSection />}
          <Requesting />
        </>
      );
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
 * FTUE05c, the code page, now the pairing page (DR-04, C137). With the guide
 * window up (Android) it only points to it: the window is a slideshow of the
 * steps to take in WhatsApp, "Continue in WhatsApp" is the main button, and
 * the code with its copy icon is here too. Without the window (iOS, whose
 * Live Activity shows the code, or a phone that cannot float one) the page
 * carries the steps itself. Every wait ends in a reason and a fix (C131): a
 * code that was not asked for in time, a countdown that ran out, a refused
 * relink.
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
  const pointer = pointsToWindow(view);
  return (
    <FirstRunPage
      title={pointer ? "Follow the Steps" : "Enter This Code"}
      subtitle={
        pointer
          ? "A small window floats over your screen and guides you through WhatsApp. Continue in WhatsApp, then follow it."
          : "Open WhatsApp and type it in under Linked devices. It expires soon."
      }
      onBack={props.onBack}
      actions={actionsOf(props)}
      form={<Body {...props} />}
    />
  );
}
