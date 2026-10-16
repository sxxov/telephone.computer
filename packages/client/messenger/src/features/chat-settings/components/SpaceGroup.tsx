import { ConfirmDialog } from "../../../ui/components/ConfirmDialog";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { removeFromSpaceText } from "../text";
import { Block } from "./Block";

export type SpaceGroupProps = {
  /** The Space the chat is shared with. */
  name: string;
  /** What the last removal said when it did not go through; "" otherwise. */
  status: string;
  removing: boolean;
  /** The confirmation is open. */
  asking: boolean;
  onOpen: () => void;
  onAskRemove: () => void;
  onConfirmRemove: () => void;
  onCancel: () => void;
};

/**
 * The Space this chat is shared with, and Remove from Space behind its
 * confirmation. The caption under the group says what removing does.
 */
export function SpaceGroup(props: r<SpaceGroupProps>) {
  const caption = removeFromSpaceText(props.name);
  return (
    <Block>
      <ListGroup
        inset="icon"
        footer={props.status === "" ? caption : props.status}
      >
        <ListRow
          title="Space"
          value={props.name}
          chevron
          leading={<IconTile icon="space" tone={{ kind: 3 }} />}
          onPress={props.onOpen}
        />
        <ListRow
          title="Remove from Space"
          destructive
          disabled={props.removing}
          leading={<IconTile icon="space" tone="destructive" />}
          onPress={props.onAskRemove}
        />
      </ListGroup>
      <ConfirmDialog
        visible={props.asking}
        title="Remove from Space?"
        message={caption}
        actions={[
          {
            label: "Remove",
            tone: "destructive",
            onPress: props.onConfirmRemove,
          },
        ]}
        onCancel={props.onCancel}
      />
    </Block>
  );
}
