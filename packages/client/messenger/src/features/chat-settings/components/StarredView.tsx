import { IconTile } from "../../../ui/components/IconTile";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";

export type StarredViewProps = {
  /** How many starred messages the chat has. */
  count: number;
  onOpen: () => void;
};

/** The row that opens the chat's starred messages (ui.md 3.5), with how many there are. */
export function StarredView(props: r<StarredViewProps>) {
  return (
    <FormSection>
      <FormRow
        title="Starred messages"
        value={String(props.count)}
        chevron
        leading={<IconTile icon="star" tone="tint" />}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
