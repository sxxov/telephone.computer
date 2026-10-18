import { IconTile } from "../../../ui/components/IconTile";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";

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
        value={props.name}
        chevron
        leading={<IconTile icon="space" tone="tint" />}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
