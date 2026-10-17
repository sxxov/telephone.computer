import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../groups/components/form/FormRow";
import { FormSection } from "../../../groups/components/form/FormSection";
import { FormToggle } from "../../../groups/components/form/FormToggle";

/** The preview setting of this phone (Android), and where the read of it stands. */
type PreviewView = {
  /** Whether notifications show the sender and a preview; undefined until the setting is read. */
  value: boolean | undefined;
  /** The setting is being read, or could not be (then it stays out of reach). */
  reading: boolean;
  saving: boolean;
  onChange: (previews: boolean) => void;
};

/** What the system lets the app do about notifications (iOS), and the way to its settings. */
type SystemView = {
  /** "On" or "Off"; null until the system has answered. */
  value: string | null;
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
};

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
    <FormToggle
      label="Show sender and message preview"
      value={preview.value}
      disabled={preview.saving}
      onValueChange={preview.onChange}
    />
  );
}

/**
 * This phone's notification setting (C123): on Android whether a notification
 * shows the sender and a preview, kept on this phone and not synced; on iOS
 * the system's permission, which only the system's settings change, so the row
 * opens them.
 */
export function NotificationsGroup(props: r<NotificationsViewProps>) {
  const { system, preview } = props;
  return (
    <>
      <FormSection
        title="Notifications"
        {...(props.caption === "" ? {} : { footer: props.caption })}
      >
        {system !== null && (
          <FormRow
            title="Allow notifications"
            {...(system.value === null ? {} : { value: system.value })}
            chevron
            leading={<IconTile icon="bell" tone={{ kind: 1 }} />}
            accessibilityLabel={`Allow notifications${system.value === null ? "" : `, ${system.value}`}. Opens your phone's settings`}
            onPress={system.onOpen}
          />
        )}
        {preview !== null && <Preview preview={preview} />}
      </FormSection>
      {props.muted !== null && (
        <FormSection>
          <FormRow
            title="Muted chats"
            value={props.muted}
            leading={<IconTile icon="mute" tone={{ kind: 1 }} />}
          />
        </FormSection>
      )}
    </>
  );
}
