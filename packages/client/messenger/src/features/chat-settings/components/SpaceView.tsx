import { FormRow, FormSection } from "../../../ui";

export type SpaceViewProps = {
  /** The Space the chat is shared with. */
  name: string;
  onOpen: () => void;
};

/**
 * The Space this chat is shared with, under its own header (C137): "View
 * Space", with the Space's name, opens it. Taking the chat out of the Space is
 * a privacy action, in the Privacy & Security section.
 */
export function SpaceView(props: r<SpaceViewProps>) {
  return (
    <FormSection title="Space">
      <FormRow
        title="View Space"
        leading={{ kind: "tile", icon: "space", tone: "accent" }}
        trailing={{ kind: "value", value: props.name, chevron: true }}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
