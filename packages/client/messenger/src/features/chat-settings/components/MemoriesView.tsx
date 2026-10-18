import { IconTile } from "../../../ui/components/IconTile";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { countValue, type MemoryCount } from "../memory-count";

export type MemoriesViewProps = {
  count: MemoryCount;
  /** Opens this chat's memories in Search. */
  onOpen: () => void;
};

/**
 * This chat's memories under their own header (C137): "View memories", with
 * how many there are, opens them in Search. Clearing them is a privacy action,
 * in the Privacy & Security section.
 */
export function MemoriesView(props: r<MemoriesViewProps>) {
  const value = countValue(props.count);
  return (
    <FormSection title="Memories">
      <FormRow
        title="View memories"
        chevron
        leading={<IconTile icon="memory" tone="tint" />}
        {...(value === undefined ? {} : { value })}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
