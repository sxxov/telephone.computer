import { FormRow, FormSection } from "../../../ui";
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
        leading={{ kind: "tile", icon: "memory", tone: "accent" }}
        trailing={
          value === undefined
            ? { kind: "chevron" }
            : { kind: "value", value, chevron: true }
        }
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
