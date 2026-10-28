import { FormRow, FormSection } from "../../../ui";
import { countValue, type MemoryCount } from "../memory-count";

/** One no-break space: the value's line held at the row's own style while the count is on its way (until the kit's value slot draws it as a skeleton). */
const HELD = "\u00A0";

export type MemoriesViewProps = {
  /** How many memories there are; `loading` while the server has not said, and the row is drawn at once with its value on its way. */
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
  const waiting = props.count.kind === "loading";
  return (
    <FormSection title="Memories">
      <FormRow
        title="View memories"
        {...(waiting ? { accessibilityLabel: "View memories" } : {})}
        leading={{ kind: "tile", icon: "memory" }}
        trailing={
          waiting
            ? { kind: "value", value: HELD, chevron: true }
            : value === undefined
              ? { kind: "chevron" }
              : { kind: "value", value, chevron: true }
        }
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
