import { FormRow, FormSection } from "../../../../ui";

const IDLE = "They load again when you open them.";

export type StorageViewProps = {
  /** What the cache holds now ("84.0 MB"); "" until known. */
  size: string;
  /** What the last clear freed, or "" before one ran. */
  result: string;
  /** No linked app has a cache to clear, or a clear is running. */
  disabled: boolean;
  onClear: () => void;
};

/** The photos and files read from the apps and kept on this phone, and the way to clear them (a loss, so red). */
export function StorageGroup(props: r<StorageViewProps>) {
  return (
    <FormSection
      title="Storage"
      {...(props.result === "" ? {} : { footer: props.result })}
    >
      <FormRow
        title="Cached photos and media"
        subtitle={props.size === "" ? IDLE : props.size}
        leading={{ kind: "tile", icon: "photo" }}
        // R3-58: Clear is the row's destructive button, its trash glyph before its word.
        trailing={{
          kind: "button",
          label: "Clear",
          accessibilityLabel: "Clear cached photos and media",
          icon: "trash",
          tone: "destructive",
          disabled: props.disabled,
          onPress: props.onClear,
        }}
      />
    </FormSection>
  );
}
