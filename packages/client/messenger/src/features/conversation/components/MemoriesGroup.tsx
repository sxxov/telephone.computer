import { ActionMenu } from "../../../ui/components/ActionMenu";
import { ActionRow } from "../../../ui/components/ActionRow";
import type { Layout } from "../../../ui/components/layout";
import {
  SHARED_MEMORY_TEXT,
  ownerChip,
  type MemoryEntry,
} from "../memory-marks";

export type MemoriesGroupProps = {
  /** The first memories of the message, in the order the API lists them. */
  entries: readonly MemoryEntry[];
  /** How many memories cite the message: more than the rows add "View all". */
  count: number;
  /** Opens one memory's sources. */
  onOpenMemory: (id: string) => void;
  /** Opens this chat's memories in Search. */
  onViewAll: () => void;
  layout?: Layout | undefined;
};

/**
 * The long-press menu's "Memories" group: a separate glass group under the
 * actions, titled "Memories", with one row per memory (one line of its text, its
 * owner chip and a chevron) that opens its sources.
 */
export function MemoriesGroup(props: r<MemoriesGroupProps>) {
  return (
    <ActionMenu label="Memories" title="Memories" layout={props.layout}>
      {props.entries.map((entry: r<MemoryEntry>) => (
        <ActionRow
          key={entry.id}
          label={entry.text ?? SHARED_MEMORY_TEXT}
          chip={ownerChip(entry)}
          chevron
          accessibilityHint="Opens where it came from"
          onPress={() => props.onOpenMemory(entry.id)}
        />
      ))}
      {props.count > props.entries.length && (
        <ActionRow
          label="View all message memories…"
          tone="tint"
          chevron
          onPress={props.onViewAll}
        />
      )}
    </ActionMenu>
  );
}
