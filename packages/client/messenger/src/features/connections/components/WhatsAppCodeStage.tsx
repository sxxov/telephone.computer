import { TRY_AGAIN } from "../../../lib/copy";
import {
  Callout,
  CodeDisplay,
  FlowPage,
  IconList,
  Spinner,
  type ActionAreaProps,
} from "../../../ui";
import { displayNote } from "../pairing-display-copy";
import { guideStatus, type GuideState } from "../whatsapp-guide";
import { RELINK_CODE } from "../whatsapp-pairing-steps";
import { pointsToWindow, type CodeView } from "../whatsapp-stages";
import { LinkedArt } from "./LinkedArt";

/** What the main button says: the window, or the Live Activity, goes with the person into WhatsApp. */
const CONTINUE = "Continue in WhatsApp";
const NEW_CODE = "Get a new code";

/** The short steps under the code, when no window carries them. */
const STEPS = [
  { icon: "whatsapp", text: "Open WhatsApp and tap Settings" },
  { icon: "link", text: "Tap Linked devices, then Link a device" },
  { icon: "phone", text: "Tap Link with phone number instead" },
  { icon: "selectText", text: "Type the code above" },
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

/**
 * Where the steps are while the guide window is up (DR-04): the window, not
 * this page. A callout (§0 R-10, R3-06) whose picture slot takes the
 * window's demo once the owner's pictures exist (DR-11).
 */
function Pointer(props: r<{ guide: GuideState | null }>) {
  const step = props.guide === null ? "" : guideStatus(props.guide);
  return (
    <Callout
      icon="pictureInPicture"
      title="Follow the floating window"
      body={`${step === "" ? "" : `${step}. `}It shows what to tap in WhatsApp, step by step. Tap it for Back and Next.`}
    />
  );
}

/**
 * Where the platform put the code outside the app, as it answered (NU-14):
 * the Live Activity, a notification, or nothing. A callout (R3-06) whose
 * picture slot takes the Live Activity's demo once there is one (DR-11).
 */
function Where(props: r<{ note: string }>) {
  return <Callout icon="info" body={props.note} />;
}

/** The waiting page's blocks: the pointer or the steps, the code with its countdown, and the wait. */
function Waiting(props: r<{ view: Extract<CodeView, { kind: "waiting" }> }>) {
  const { view } = props;
  const pointer = pointsToWindow(view);
  // Where the platform put the code, as it answered: nothing is promised that it did not draw.
  const where = pointer ? null : displayNote(view.presentation);
  return (
    <>
      {pointer ? <Pointer guide={view.guide} /> : null}
      <CodeDisplay
        key={view.code}
        value={view.code}
        copyLabel="Copy code"
        expiresAt={view.expiresAt}
      />
      {pointer ? null : <IconList items={STEPS} />}
      {where === null ? null : <Where note={where} />}
      {view.note === null ? null : (
        <Callout
          tone="warning"
          title={view.note}
          body="Open it yourself, then type the code."
        />
      )}
      <Spinner label="Waiting for WhatsApp…" />
    </>
  );
}

/** What a failure is called: the refused relink is a different problem from a link that went wrong. */
function failureTitle(code: string | null): string {
  return code === RELINK_CODE
    ? "WhatsApp is already linked on this phone"
    : "WhatsApp could not link";
}

/** The blocks of each state of the code page; the linked page has none. */
function Body(props: r<{ view: CodeView }>) {
  const { view } = props;
  switch (view.kind) {
    case "waiting":
      return <Waiting view={view} />;
    case "requesting":
      return (
        <>
          {pointsToWindow(view) ? <Pointer guide={view.guide} /> : null}
          <Spinner label="Asking WhatsApp for your code…" />
        </>
      );
    case "expired":
      return (
        <Callout
          tone="warning"
          title="This code has expired"
          body="Get a new code and enter it in WhatsApp."
        />
      );
    case "failed":
      return (
        <Callout
          tone="destructive"
          title={failureTitle(view.code)}
          body={view.message}
        />
      );
    case "linked":
      return null;
  }
}

/** The buttons of each state: the wait continues in WhatsApp, a new code one quiet tap away; every ending offers its way out. */
function actionsOf(props: r<CodeStageProps>): ActionAreaProps {
  const { view } = props;
  const primary = { label: CONTINUE, onPress: props.onOpenWhatsApp };
  if (view.kind === "waiting")
    return {
      primary,
      secondary: {
        label: NEW_CODE,
        emphasis: "tertiary",
        onPress: props.onNewCode,
      },
    };
  if (view.kind === "requesting")
    // The window's first steps need no code, so with it up the person may go on.
    return pointsToWindow(view)
      ? { primary }
      : {
          // The page's spinner says it waits; the button only holds.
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
  return { primary: { label: NEW_CODE, onPress: props.onNewCode } };
}

/** The footnote of each state: how long a request takes, or when the wait ends. */
function noteOf(view: r<CodeView>): string | undefined {
  if (view.kind === "waiting")
    return "We move on as soon as the link goes through.";
  return view.kind === "requesting" ? "This takes a few seconds." : undefined;
}

/**
 * FTUE05c, the pairing page (DR-04, C137). With the guide window up
 * (Android) it points to it in a callout: the window is a slideshow of the
 * steps to take in WhatsApp, "Continue in WhatsApp" is the main button, and
 * the code is here too, on the kit's code display with its copy button and
 * countdown (R3-05). Without the window (iOS, whose Live Activity shows the
 * code, or a phone that cannot float one) the page lists the steps itself
 * and says where the code is shown. Every wait ends in a reason and a fix
 * (C131): a code that was not asked for in time, a countdown that ran out, a
 * refused relink.
 */
export function WhatsAppCodeStage(props: r<CodeStageProps>) {
  const { view } = props;
  if (view.kind === "linked")
    return (
      <FlowPage
        title="WhatsApp Linked"
        subtitle="Your WhatsApp chats will start showing up in a moment."
        illustration={<LinkedArt network="whatsapp" />}
        action={{ primary: { label: "Continue", onPress: props.onContinue } }}
      />
    );
  const pointer = pointsToWindow(view);
  const note = noteOf(view);
  return (
    <FlowPage
      title={pointer ? "Follow the Steps" : "Enter This Code"}
      subtitle={
        pointer
          ? "A small window floats over your screen and guides you through WhatsApp. Continue in WhatsApp, then follow it."
          : "Open WhatsApp and type it in under Linked devices. It expires soon."
      }
      onBack={props.onBack}
      {...(note === undefined ? {} : { note })}
      action={actionsOf(props)}
    >
      <Body view={view} />
    </FlowPage>
  );
}
