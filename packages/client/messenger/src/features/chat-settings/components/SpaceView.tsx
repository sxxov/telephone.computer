import { IconTile } from "../../../ui/components/IconTile";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { removeFromSpaceText } from "../text";

export type SpaceViewProps = {
  /** The Space the chat is shared with. */
  name: string;
  /** What the last removal said when it did not go through; "" otherwise. */
  status: string;
  removing: boolean;
  onOpen: () => void;
  /** Asks the confirmation: the screen asks it in the native dialog. */
  onAskRemove: () => void;
};

/**
 * The Space this chat is shared with, and Remove from Space, which asks first.
 * The caption under the rows says what removing does, or why it did not go
 * through.
 */
export function SpaceView(props: r<SpaceViewProps>) {
  return (
    <FormSection
      footer={
        props.status === "" ? removeFromSpaceText(props.name) : props.status
      }
    >
      <FormRow
        title="Space"
        value={props.name}
        chevron
        leading={<IconTile icon="space" tone="tint" />}
        onPress={props.onOpen}
      />
      <FormRow
        title="Remove from Space"
        tone="destructive"
        disabled={props.removing}
        busy={props.removing}
        leading={<IconTile icon="space" tone="destructive" />}
        onPress={props.onAskRemove}
      />
    </FormSection>
  );
}
