import { FormRow, FormSection } from "../../../ui";
import { removeFromSpaceText } from "../text";

/** Taking this chat out of the Space it is shared with. */
export type SpaceRemovalView = {
  /** What the last removal said when it did not go through; "" otherwise. */
  status: string;
  removing: boolean;
  /** Asks the confirmation in the app's dialog. */
  onAskRemove: () => void;
};

export type SpaceViewProps = {
  /** The Space the chat is shared with. */
  name: string;
  onOpen: () => void;
  removal: SpaceRemovalView;
};

/**
 * The Space this chat is shared with, under its own header: "View Space", with
 * the Space's name, opens it; Remove from Space ends the section (ui.md 3.5),
 * with the caption that says what it does, or why the last one did not go
 * through.
 */
export function SpaceView(props: r<SpaceViewProps>) {
  const { removal } = props;
  const caption =
    removal.status === "" ? removeFromSpaceText(props.name) : removal.status;
  return (
    <FormSection title="Space" footer={caption}>
      <FormRow
        title="View Space"
        leading={{ kind: "tile", icon: "space" }}
        trailing={{ kind: "value", value: props.name, chevron: true }}
        onPress={props.onOpen}
      />
      <FormRow
        title="Remove from Space"
        tone="destructive"
        disabled={removal.removing}
        busy={removal.removing}
        leading={{ kind: "tile", icon: "space", tone: "destructive" }}
        onPress={removal.onAskRemove}
      />
    </FormSection>
  );
}
