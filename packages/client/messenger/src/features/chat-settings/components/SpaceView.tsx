import { FormRow, FormSection } from "../../../ui";

/** One no-break space: the value's line held at the row's own style while the Space is on its way (until the kit's value slot draws it as a skeleton). */
const HELD = "\u00A0";

export type SpaceViewProps = {
  /** The Space the chat is shared with; null while the server has not said (the row is drawn at once, its value on its way). */
  name: string | null;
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
        {...(props.name === null ? { accessibilityLabel: "View Space" } : {})}
        leading={{ kind: "tile", icon: "space" }}
        trailing={{
          kind: "value",
          value: props.name ?? HELD,
          chevron: true,
        }}
        onPress={props.onOpen}
      />
    </FormSection>
  );
}
