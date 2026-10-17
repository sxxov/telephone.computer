import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { Block } from "./Block";

export type StarredGroupProps = {
  /** How many starred messages the chat has. */
  count: number;
  onOpen: () => void;
};

/** The row that opens the chat's starred messages (ui.md 3.5), with how many there are. */
export function StarredGroup(props: r<StarredGroupProps>) {
  return (
    <Block>
      <ListGroup inset="icon">
        <ListRow
          title="Starred messages"
          value={String(props.count)}
          chevron
          leading={<IconTile icon="star" tone={{ kind: 6 }} />}
          onPress={props.onOpen}
        />
      </ListGroup>
    </Block>
  );
}
