import { ConfirmDialog } from "../../../ui/components/ConfirmDialog";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { clearCaption, type ClearStep } from "../clear";
import {
  clearMessage,
  countValue,
  hasMemories,
  type MemoryCount,
} from "../memory-count";
import { Block } from "./Block";

export type MemoriesGroupProps = {
  /** The chat's name, which the confirmation names. */
  title: string;
  count: MemoryCount;
  clear: ClearStep;
  /** The confirmation is open. */
  asking: boolean;
  /** Opens this chat's memories in Search. */
  onOpen: () => void;
  onAskClear: () => void;
  onConfirmClear: () => void;
  onCancel: () => void;
};

function footer(step: ClearStep): { footer?: string } {
  const caption = clearCaption(step);
  return caption === undefined ? {} : { footer: caption };
}

/**
 * This chat's memories: how many there are, where to read them, and Clear all
 * memories behind its confirmation. Clearing invalidates every memory that
 * cites this chat, as deleting a source does (ui.md 3.5).
 */
export function MemoriesGroup(props: r<MemoriesGroupProps>) {
  const value = countValue(props.count);
  const clearing = props.clear === "clearing";
  return (
    <Block>
      <ListGroup inset="icon" {...footer(props.clear)}>
        <ListRow
          title="Memories"
          chevron
          leading={<IconTile icon="memory" tone="tint" />}
          {...(value === undefined ? {} : { value })}
          onPress={props.onOpen}
        />
        {(hasMemories(props.count) || clearing) && (
          <ListRow
            title="Clear all memories"
            destructive
            disabled={clearing}
            leading={<IconTile icon="trash" tone="destructive" />}
            onPress={props.onAskClear}
          />
        )}
      </ListGroup>
      <ConfirmDialog
        visible={props.asking}
        title="Clear all memories?"
        message={clearMessage(props.count, props.title)}
        actions={[
          {
            label: "Clear",
            tone: "destructive",
            onPress: props.onConfirmClear,
          },
        ]}
        onCancel={props.onCancel}
      />
    </Block>
  );
}
