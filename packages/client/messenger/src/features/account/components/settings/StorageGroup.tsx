import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../groups/components/form/FormRow";
import { FormSection } from "../../../groups/components/form/FormSection";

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

/** The photos and files read from the apps and kept on this phone, and the way to clear them. */
export function StorageGroup(props: r<StorageViewProps>) {
  return (
    <FormSection
      title="Storage"
      {...(props.result === "" ? {} : { footer: props.result })}
    >
      <FormRow
        title="Cached photos and media"
        subtitle={props.size === "" ? IDLE : props.size}
        leading={<IconTile icon="photo" tone={{ kind: 5 }} />}
        button={{
          label: "Clear",
          accessibilityLabel: "Clear cached photos and media",
          icon: "trash",
          disabled: props.disabled,
          onPress: props.onClear,
        }}
      />
    </FormSection>
  );
}
