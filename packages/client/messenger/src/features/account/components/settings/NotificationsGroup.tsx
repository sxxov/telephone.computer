import { FormRow, FormSection } from "../../../../ui";

/** The preview setting of this phone (Android), and where the read of it stands. */
type PreviewView = {
  /** Whether notifications show the sender and a preview; undefined until the setting is read. */
  value: boolean | undefined;
  /** The setting is being read, or could not be (then it stays out of reach). */
  reading: boolean;
  saving: boolean;
  onChange: (previews: boolean) => void;
};

/** What the system lets the app do about notifications (iOS), and the way to change it. */
type SystemView = {
  /** The app has never asked: the row asks, with the system's own prompt. */
  ask: boolean;
  /** "On" or "Off"; null until the system has answered. */
  value: string | null;
  /** The system's prompt is showing. */
  asking: boolean;
  onAsk: () => void;
  /** Opens the system's settings. */
  onOpen: () => void;
};

export type NotificationsViewProps = {
  /** iOS: the row that shows the system's permission and opens its settings. Null on Android. */
  system: SystemView | null;
  /** Android: this phone's preview switch. Null on iOS, whose lock-screen settings own it. */
  preview: PreviewView | null;
  /** What the switch does, or why it did not change; "" for none. */
  caption: string;
  /** How many chats the source muted, as the row shows it ("2", "2+"); null until known. */
  muted: string | null;
  /** The count is still being read: the row is there with the kit's pending value (two digits of ink) in its place. */
  mutedPending?: boolean;
};

/** How many characters the muted count will have ("12"), for the pending value's bar. */
const MUTED_CHARS = 2;

/**
 * The iOS row. Until the app has asked, it asks: iOS lists the app's
 * notifications in its settings only after the prompt was shown, so the
 * settings would have nothing to turn on. Afterwards it shows the answer and
 * opens the settings, the only place the answer changes.
 */
function System(props: r<{ system: SystemView }>) {
  const { system } = props;
  if (system.ask)
    return (
      <FormRow
        title="Turn on notifications"
        busy={system.asking}
        disabled={system.asking}
        leading={{ kind: "tile", icon: "bell" }}
        accessibilityLabel="Turn on notifications. Asks your phone to allow them"
        onPress={system.onAsk}
      />
    );
  return (
    <FormRow
      title="Allow notifications"
      leading={{ kind: "tile", icon: "bell", tone: "neutral" }}
      trailing={
        system.value === null
          ? { kind: "chevron" }
          : { kind: "value", value: system.value, chevron: true }
      }
      accessibilityLabel={`Allow notifications${system.value === null ? "" : `, ${system.value}`}. Opens your phone's settings`}
      onPress={system.onOpen}
    />
  );
}

function Preview(props: r<{ preview: PreviewView }>) {
  const { preview } = props;
  // Until the setting is read there is no value to show: the row waits, switched off, instead of showing a guess.
  if (preview.value === undefined)
    return (
      <FormRow
        title="Show sender and message preview"
        busy={preview.reading}
        disabled
      />
    );
  return (
    <FormRow
      title="Show sender and message preview"
      trailing={{
        kind: "switch",
        value: preview.value,
        disabled: preview.saving,
        onChange: preview.onChange,
      }}
    />
  );
}

/**
 * This phone's notification setting (C123): on Android whether a notification
 * shows the sender and a preview, kept on this phone and not synced; on iOS
 * the system's permission: asked for once, with the system's prompt, and after
 * that changed only in the system's settings, which the row opens. The chats
 * the sources muted are counted in the same section, so the caption sits under
 * the section rather than against the next one.
 */
export function NotificationsGroup(props: r<NotificationsViewProps>) {
  const { system, preview } = props;
  return (
    <FormSection
      title="Notifications"
      {...(props.caption === "" ? {} : { footer: props.caption })}
    >
      {system !== null && <System system={system} />}
      {preview !== null && <Preview preview={preview} />}
      {(props.muted !== null || props.mutedPending === true) && (
        <FormRow
          title="Muted chats"
          trailing={
            props.muted === null
              ? { kind: "pending", chars: MUTED_CHARS }
              : { kind: "value", value: props.muted }
          }
          // Titles in a section line up: the preview switch's row has no glyph, so this row has none beside it either.
          {...(system === null
            ? {}
            : {
                leading: { kind: "tile" as const, icon: "mute" as const },
              })}
        />
      )}
    </FormSection>
  );
}
