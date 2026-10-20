import { Icon } from "../primitives/Icon";
import { Touchable } from "../primitives/Touchable";
import { dialogs } from "./dialogs";

export type InfoPopoverProps = {
  /** What the mark explains, as the explanation's heading. */
  title: string;
  /** The short explanation. */
  body: string;
  /** What a screen reader says for the (i): "About sync status". */
  accessibilityLabel: string;
};

/**
 * A tappable (i) beside a status mark that needs a word of explanation.
 * Stub: it tells the explanation in a dialog; UL-14 draws a popover.
 */
export function InfoPopover(props: r<InfoPopoverProps>) {
  return (
    <Touchable
      onPress={() =>
        void dialogs.tell({ title: props.title, message: props.body })
      }
      accessibilityLabel={props.accessibilityLabel}
    >
      <Icon name="info" size="inline" tone="secondary" />
    </Touchable>
  );
}
