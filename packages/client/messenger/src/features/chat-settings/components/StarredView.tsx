import { FormRow, FormSection } from "../../../ui";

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
        leading={{ kind: "tile", icon: "star", tone: "accent" }}
        trailing={{ kind: "value", value: String(props.count), chevron: true }}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
